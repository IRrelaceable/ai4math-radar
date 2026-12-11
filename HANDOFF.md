# AI4Math 生态雷达交接说明

整理日期：2026-12-11。交接包使用当前工作目录快照，包含尚未提交的功能和数据改动；不依赖 Git 提交是否完成。项目为 Next.js 14 / React 18 / TypeScript，默认以 JSON 存储，构建中英文静态站点。

## 接手运行

使用 **Node.js 22.19 或更高版本**，推荐与 CI 一致使用 Node.js 22 的较新补丁版本。当前锁定的 undici 要求 Node.js >=22.19，better-sqlite3 要求 >=22；旧 README 的 Node.js 20 要求已更正。

```powershell
npm ci
Copy-Item .env.example .env
npm run dev
```

中文：`http://localhost:3000`，英文：`http://localhost:3001/en/`。本机同步服务监听 127.0.0.1:3100。启动前确认端口空闲。

示例配置默认使用 mock 模型，无需真实密钥即可开发、浏览现有数据和构建。真实采集需自行在 `.env` 配置模型服务；原机器的 `.env` 未打包。不要把真实密钥写入源码或推送到仓库。

```powershell
npm run typecheck
npm run lint
npm test
npm run data
npm run audit:data
npm run build:site
```

`audit:data` 依赖前一步生成的公开数据。`build:site` 生成 `dist/` 中文站及 `dist/en/` 英文站，本身不上传；构建前关闭开发服务器。已有 GitHub 仓库推送 main 会触发 Pages 发布，首次在新仓库部署需要配置 Pages、Actions 权限，以及可选的 SITE_BASE / SITE_URL。

## 交付内容

- `ai4math-source-*.zip`：源码、锁文件、配置示例、测试、公开事件与策展数据、文档和数学报告原件，适用于开发和重新构建。
- `ai4math-resume-data-*.zip`：同一快照的完整 JSON 采集目录，包括原文、发现进度、待处理队列、历史与排除记录。仅供内部续接，不放入 public 或公开仓库。
- 每个 ZIP 内的 `HANDOFF-MANIFEST.json` 记录逐文件 SHA-256；旁边的 `checksums.sha256` 记录两个 ZIP 的校验和。两个 ZIP 均有 `ai4math-research-tracker/` 顶层目录。

继续原机器的采集任务时，在首次采集前将续接数据包解压到与源码包相同的位置，覆盖 `data/ingested/` 同名文件，保持队列与游标来自同一快照。源码包移除了错误正文，回退了存在未完成工作的来源游标，并排除了待处理 watch 基线；单独源码包不保留完整采集续跑上下文。

未打包：node_modules、Next 构建目录、dist、生成的 public/data、.git、.env、本机调试与设计缓存、SQLite 历史备份及旧 JSON 迁移备份。源码包保留 `.github/` 和 `.env.example`。Git 历史与远程访问权限请通过原仓库移交。

数学档案八份报告保留在 `public/reports/math-archive/`，原文件名与校验和见其 manifest；根目录重复报告文件夹已逐文件核对后移除。

## 代码与数据入口

| 内容 | 位置 |
| --- | --- |
| 页面与展示组件 | app/、components/ |
| 采集、分类、摘要与关联 | agents/researchTracker/、lib/sources/、scripts/ingest.ts |
| JSON 存储 | lib/db/、data/ingested/ |
| 人工策展、排除决定 | data/seed/、data/curation/excluded-events.json |
| 数学档案与本地复测 | data/lab-archive/、components/labs/ |
| 存储与发布操作说明 | docs/json-storage.md |
| 发布流程 | .github/workflows/publish.yml |

SQLite / Prisma 代码保留作历史迁移、对照测试和本地实验，正常开发与发布不需要启动数据库，不应仅因生产使用 JSON 就删除这些代码与依赖。

## 最近检查与待处理问题

2026-12-11 的检查：TypeScript、ESLint、434 项数据查询审计通过；默认中文生产构建生成 1,083 个页面。全量测试为 550 通过、5 失败，均在 Windows 沙箱的 JSON 文件原子替换处报错；改用项目内临时目录后专项复测为 4 通过、1 失败。此次没有重新验证双语完整发布或浏览器交互，未宣称全部测试通过。上述检查发生在清理可再生文件之前，本次整理不修改业务逻辑。

1. `scripts/sync-server.mjs:56`：请求中的 sources 参数拼接到 shell 命令，存在本地同步接口命令注入风险。应改为参数数组及来源白名单。
2. `app/research/[slug]/page.tsx:34`：模块级详情缓存没有随采集数据变化失效，开发服务器同步后可能仍显示旧关联。应与存储版本一起失效。
3. `lib/db/jsonFiles.ts:10`：Windows 文件 rename 偶发 EPERM/UNKNOWN，缺少有限重试，影响采集写入和测试。
4. 发布工作流未执行测试和 lint，Next 构建显式跳过 lint；建议修复失败后补齐发布前检查。

## 再次打包

需要 Python 3.11+（仅打包工具使用，项目运行不需要 Python）：

```powershell
python scripts/package_handoff.py
```

脚本按允许的目录与文件生成两份 ZIP，包含未提交文件；不会删除工作目录内容或修改原始采集状态。遇到与本机 `.env` 一致的凭据字节时会停止打包，报错只显示变量名和文件路径。该检测不能替代对未知凭据或压缩附件的人工审查。

清理后原机器仍保留 `.env`、`.git`、`.cache`、`.oil-ui`、`.workbuddy`、`data/runtime` 与 JSON 迁移备份，供原持有人恢复；它们均不进入交接包。重新开发前执行 `npm ci`。
