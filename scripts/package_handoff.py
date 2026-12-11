"""Package the current workspace without dependencies, local secrets or build output."""
from __future__ import annotations

import hashlib
import json
import re
import zipfile
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PREFIX = "ai4math-research-tracker/"
PUBLIC_STATE = {
    "README.md", "events.json", "fingerprints.json", "custom-sources.json",
    "source-status.json", "watch-state.json",
}
ROOT_FILES = {
    ".env.example", ".eslintrc.json", ".gitattributes", ".gitignore",
    "HANDOFF.md", "README.md", "README.en.md", "project_management.md",
    "package.json", "package-lock.json", "next-env.d.ts", "next.config.mjs",
    "postcss.config.mjs", "tailwind.config.ts", "tsconfig.json", "vitest.config.ts",
}
SOURCE_DIRS = {
    ".github", "agents", "app", "components", "data", "docs", "lib",
    "prisma", "public", "reports", "scripts", "types",
}


def eligible(relative: Path) -> bool:
    parts = relative.parts
    if any(p in {"__pycache__", "node_modules", ".git"} for p in parts):
        return False
    if relative.name.startswith(".env") and relative.name != ".env.example":
        return False
    if relative.suffix in {".pyc", ".log", ".tmp", ".tsbuildinfo", ".db", ".sqlite"}:
        return False
    if parts[:2] == ("data", "runtime"):
        return False
    if parts[:2] == ("data", "ingested"):
        return len(parts) == 3 and parts[2] in PUBLIC_STATE
    if parts[:2] in {("public", "data"), ("public", "sqlite")}:
        return False
    return True


def candidates() -> tuple[list[Path], list[Path]]:
    source = [ROOT / name for name in sorted(ROOT_FILES)]
    for name in sorted(SOURCE_DIRS):
        for file in sorted((ROOT / name).rglob("*")):
            if file.is_symlink():
                raise RuntimeError(f"Refusing symlink: {file.relative_to(ROOT)}")
            if file.is_file() and eligible(file.relative_to(ROOT)):
                source.append(file)
    resume = [p for p in sorted((ROOT / "data/ingested").rglob("*"))
              if p.is_file() and p.name not in {".json-migration.json", "json-private-backup.json"}
              and p.suffix not in {".tmp", ".log"}]
    for file in source + resume:
        if file.is_symlink() or not file.is_file() or not file.resolve().is_relative_to(ROOT):
            raise RuntimeError(f"Invalid package input: {file}")
    return source, resume


def credentials() -> list[tuple[str, bytes]]:
    file = ROOT / ".env"
    if not file.exists():
        return []
    found = []
    for line in file.read_text(encoding="utf-8-sig").splitlines():
        match = re.match(r"\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$", line)
        if not match or not re.search(r"KEY|TOKEN|PASSWORD|SECRET|DATABASE_URL", match[1]):
            continue
        value = match[2].strip("\"'")
        if len(value) >= 8 and "..." not in value and value.lower() not in {"changeme", "your_api_key"}:
            found.append((match[1], value.encode()))
    return found


def source_content(file: Path) -> bytes:
    rel = file.relative_to(ROOT).as_posix()
    raw = file.read_bytes()
    if rel == "data/ingested/source-status.json":
        statuses = json.loads(raw)
        for status in statuses.values():
            for key in ("lastError", "lastFetchError"):
                status.pop(key, None)
            if status.get("processingStatus") in {"pending", "error"} or any(
                status.get(key, 0) for key in ("pendingMaterials", "pendingTranslations", "pendingRelations")
            ):
                status.pop("cursor", None)
        return json.dumps(statuses, ensure_ascii=False, indent=2).encode()
    if rel == "data/ingested/watch-state.json":
        watches = {key: value for key, value in json.loads(raw).items() if not value.get("pending")}
        return json.dumps(watches, ensure_ascii=False, indent=2).encode()
    return raw


def pack(output: Path, files: list[Path], kind: str, stamp: str, secrets: list[tuple[str, bytes]]) -> dict:
    temporary = output.with_suffix(".zip.partial")
    manifest = {"kind": kind, "createdAt": stamp, "snapshot": "current working tree including uncommitted files", "files": []}
    try:
        with zipfile.ZipFile(temporary, "x", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
            for file in files:
                relative = file.relative_to(ROOT).as_posix()
                content = source_content(file) if kind == "source" else file.read_bytes()
                for variable, secret in secrets:
                    if secret in content:
                        raise RuntimeError(f"Configured credential {variable} found in {relative}; package stopped")
                archive.writestr(PREFIX + relative, content)
                manifest["files"].append({"path": relative, "bytes": len(content), "sha256": hashlib.sha256(content).hexdigest()})
            archive.writestr(PREFIX + "HANDOFF-MANIFEST.json", json.dumps(manifest, ensure_ascii=False, indent=2))
        with zipfile.ZipFile(temporary) as archive:
            if archive.testzip():
                raise RuntimeError("Archive CRC check failed")
            for item in manifest["files"]:
                if hashlib.sha256(archive.read(PREFIX + item["path"])).hexdigest() != item["sha256"]:
                    raise RuntimeError(f"Archive hash mismatch: {item['path']}")
        temporary.rename(output)
    except BaseException:
        temporary.unlink(missing_ok=True)
        raise
    with output.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    return {"file": output.name, "files": len(files), "bytes": output.stat().st_size, "sha256": digest}


def main() -> None:
    # Fixed UTC+8 works on Windows without requiring a separate timezone database.
    from datetime import timedelta, timezone
    now = datetime.now(timezone(timedelta(hours=8)))
    stamp = now.isoformat(timespec="seconds")
    tag = now.strftime("%Y%m%d-%H%M%S")
    destination = ROOT / "handoff" / tag
    destination.mkdir(parents=True, exist_ok=False)
    source, resume = candidates()
    secrets = credentials()
    results = [pack(destination / f"ai4math-source-{tag}.zip", source, "source", stamp, secrets),
               pack(destination / f"ai4math-resume-data-{tag}.zip", resume, "resume-data", stamp, secrets)]
    (destination / "checksums.sha256").write_text("".join(f"{item['sha256']}  {item['file']}\n" for item in results), encoding="utf-8")
    (destination / "package-summary.json").write_text(json.dumps({"createdAt": stamp, "archives": results}, indent=2), encoding="utf-8")
    print(json.dumps({"directory": str(destination), "archives": results}, ensure_ascii=False))


if __name__ == "__main__":
    main()
