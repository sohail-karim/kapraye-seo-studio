import { describe, expect, it } from "vitest";
import { checkAll, checkResource, healthScore, type ResourceSnapshot } from "../app/lib/seo/checks";

const base = (over: Partial<ResourceSnapshot>): ResourceSnapshot => ({
  id: 1, type: "PRODUCT", handle: "x", title: "Embroidered Lawn Suit", status: "ACTIVE",
  seoTitle: null, seoDescription: "A well written description of an embroidered lawn suit from a great brand, with delivery.",
  bodyText: "", productsCount: null, seoHidden: false, imagesTotal: 2, imagesNoAlt: 0, ...over,
});
const codes = (r: ResourceSnapshot) => checkResource(r).map((i) => i.code);

describe("checks", () => {
  it("passes a clean product", () => expect(codes(base({}))).toEqual([]));
  it("finds missing and spec-dump meta descriptions", () => {
    expect(codes(base({ seoDescription: "" }))).toContain("META_MISSING");
    expect(codes(base({ seoDescription: "Shirt Length 40 InchesDyed TrouserFabric Lawn" }))).toContain("META_RUNTOGETHER");
  });
  it("finds length problems", () => {
    expect(codes(base({ seoDescription: "Too short text here." }))).toContain("META_TOO_SHORT");
    expect(codes(base({ seoDescription: "word ".repeat(40) }))).toContain("META_TOO_LONG");
  });
  it("finds noisy titles and missing alt", () => {
    expect(codes(base({ title: "Brand || Lawn || 3pc" }))).toContain("TITLE_NOISY");
    expect(codes(base({ title: "EMBROIDERED LAWN SUIT BY BRAND" }))).toContain("TITLE_NOISY");
    expect(codes(base({ imagesNoAlt: 2 }))).toContain("ALT_MISSING");
  });
  it("ignores drafts and hidden items", () => {
    expect(codes(base({ status: "DRAFT", seoDescription: "" }))).toEqual([]);
    expect(codes(base({ seoHidden: true, seoDescription: "" }))).toEqual([]);
  });
  it("flags empty collections and internal pages only", () => {
    expect(codes(base({ type: "COLLECTION", status: null, productsCount: 0, seoDescription: "" }))).toEqual(["COLLECTION_EMPTY_INDEXED"]);
    expect(codes(base({ type: "PAGE", title: "DO NOT DELETE", handle: "do-not-delete" }))).toEqual(["PAGE_INTERNAL_INDEXED"]);
    expect(codes(base({ type: "COLLECTION", status: null, productsCount: 12 }))).toContain("COLLECTION_NO_INTRO");
  });
  it("finds duplicates once per resource", () => {
    const d = "Same description used on two different product pages in this store, which Google dislikes.";
    const issues = checkAll([base({ id: 1, seoDescription: d }), base({ id: 2, seoDescription: d }), base({ id: 3 })]);
    expect(issues.filter((i) => i.code === "META_DUPLICATE").map((i) => i.resourceId)).toEqual([1, 2]);
  });
  it("scores health", () => {
    expect(healthScore(10, [])).toBe(100);
    expect(healthScore(2, [{ resourceId: 1, severity: "high" }])).toBe(50);
    expect(healthScore(1, [{ resourceId: 1, severity: "high" }, { resourceId: 1, severity: "high" }])).toBe(0);
  });
});
