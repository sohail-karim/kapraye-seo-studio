import { describe, expect, it } from "vitest";
import { breakdown, nextActions } from "../app/lib/dashboard.server";

describe("dashboard helpers", () => {
  it("scores each category by the share of pages without that issue", () => {
    const parts = breakdown({ META_MISSING: 50, META_TOO_LONG: 25, ALT_MISSING: 10 }, { PRODUCT: 80, COLLECTION: 15, PAGE: 5 });
    expect(parts.find((p) => p.key === "descriptions")!.score).toBe(25);
    expect(parts.find((p) => p.key === "images")!.score).toBe(88);
    expect(parts.find((p) => p.key === "titles")!.score).toBe(100);
  });

  it("never goes below 0 or above 100, and copes with an empty store", () => {
    expect(breakdown({ META_MISSING: 500 }, { PRODUCT: 10 })[0].score).toBe(0);
    expect(breakdown({}, {}).every((p) => p.score === 100)).toBe(true);
  });

  it("puts hiding empty pages first, then approved, review and broken URLs, then copy fixes by impact", () => {
    const a = nextActions(
      { COLLECTION_EMPTY_INDEXED: 264, META_MISSING: 40, META_RUNTOGETHER: 900, TITLE_TOO_LONG: 30, ALT_MISSING: 100 },
      { pending: 214, approved: 0, brokenOpen: 18, brokenClicks: 94 },
    );
    expect(a.map((x) => x.id)).toEqual(["hide", "review", "broken", "descriptions", "images", "titles"]);
    expect(a[0].title).toBe("Hide 264 empty or internal pages from Google");
    expect(a[3].codes).toBe("META_RUNTOGETHER,META_MISSING");
    expect(a[3].title).toBe("Meta description is a spec dump and 1 more");
  });

  it("returns nothing when there is nothing to do", () => {
    expect(nextActions({}, { pending: 0, approved: 0, brokenOpen: 0, brokenClicks: 0 })).toEqual([]);
  });
});
