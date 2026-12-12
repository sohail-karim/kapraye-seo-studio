import { describe, expect, it } from "vitest";
import { storePath, suggestTargets, tokens } from "../app/lib/seo/redirects";

describe("redirect helpers", () => {
  it("normalises store URLs", () => {
    expect(storePath("https://kapraye.com/en-us/products/Maria-B-MB-123?variant=1")).toBe("/products/maria-b-mb-123");
    expect(storePath("https://kapraye.com/collections/sana-safinaz/")).toBe("/collections/sana-safinaz");
    expect(storePath("https://kapraye.com/blogs/news/x")).toBeNull();
  });

  it("drops filler words and numbers", () => {
    expect(tokens("maria-b-embroidered-lawn-3-piece-suit-2024")).toEqual(["maria", "embroidered", "lawn"]);
  });

  it("suggests the brand collection for a deleted product", () => {
    const live = [
      { type: "COLLECTION", handle: "maria-b", title: "Maria B" },
      { type: "COLLECTION", handle: "lawn", title: "Lawn" },
      { type: "PRODUCT", handle: "sana-safinaz-lawn-01", title: "Sana Safinaz Lawn 01" },
      { type: "PRODUCT", handle: "maria-b-embroidered-lawn-mb-778", title: "Maria B MB-778" },
    ];
    const s = suggestTargets("/products/maria-b-embroidered-lawn-mb-123", live);
    expect(s[0].path).toBe("/products/maria-b-embroidered-lawn-mb-778");
    expect(s.map((x) => x.path)).toContain("/collections/maria-b");
    expect(suggestTargets("/products/zzz-qqq", live)).toEqual([]);
  });
});
