import { describe, expect, it } from "vitest";
import {
  BACKOFF_BASE_MS,
  BACKOFF_MAX_MS,
  backoffMs,
  loadSourceOverview,
  nextFailureCount,
} from "./sourceStatus";
import { getLiveResearchSources } from "@/lib/sources";

describe("source failure backoff", () => {
  it("does not delay a healthy source", () => {
    expect(backoffMs(0)).toBe(0);
    expect(backoffMs(-1)).toBe(0);
  });

  it("doubles the cooldown for each consecutive failure", () => {
    expect(backoffMs(1)).toBe(BACKOFF_BASE_MS);
    expect(backoffMs(2)).toBe(BACKOFF_BASE_MS * 2);
    expect(backoffMs(3)).toBe(BACKOFF_BASE_MS * 4);
  });

  it("caps the cooldown so a broken source is still retried", () => {
    expect(backoffMs(4)).toBe(BACKOFF_MAX_MS);
    expect(backoffMs(20)).toBe(BACKOFF_MAX_MS);
  });
});

describe("consecutive failure bookkeeping", () => {
  it("increments on error, clears on success and preserves on idle", () => {
    expect(nextFailureCount("error", undefined)).toBe(1);
    expect(nextFailureCount("error", 2)).toBe(3);
    expect(nextFailureCount("success", 3)).toBe(0);
    expect(nextFailureCount("idle", 2)).toBe(2);
  });
});

describe("public source registry", () => {
  it("groups channels by every event class they can produce, not just the fallback", () => {
    const { boards } = loadSourceOverview();
    const counts = Object.fromEntries(boards.map((b) => [b.category, b.sources.length]));
    // Mixed-feed keyword rules contribute far more channels than the single
    // default-Funding source. A regression to `defaultEventType` shows up here.
    expect(counts.Funding).toBeGreaterThan(2);
    expect(counts.PolicyCommunity).toBeGreaterThan(3);
    expect(counts.People).toBeGreaterThan(6);
  });

  it("keeps one board row per class a source serves but counts each channel once", () => {
    const { boards } = loadSourceOverview();
    const rows = boards.flatMap((b) => b.sources.map((s) => s.id));
    expect(new Set(rows).size).toBe(Object.keys(getLiveResearchSources()).length);
    expect(rows.length).toBeGreaterThan(new Set(rows).size);
  });
});
