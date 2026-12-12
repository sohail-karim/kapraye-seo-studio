import { describe, expect, it } from "vitest";
import { hasRelatedBlock, menuCollectionHandles, relatedCollections, withRelatedBlock } from "../app/lib/seo/links";

const cols = [
  { id: 1, handle: "maria-b-lawn", title: "Maria B Lawn", productsCount: 40 },
  { id: 2, handle: "maria-b", title: "Maria B", productsCount: 200 },
  { id: 3, handle: "maria-b-chiffon", title: "Maria B Chiffon", productsCount: 30 },
  { id: 4, handle: "sana-safinaz-lawn", title: "Sana Safinaz Lawn", productsCount: 25 },
  { id: 5, handle: "maria-b-velvet", title: "Maria B Velvet", productsCount: 0 },
  { id: 6, handle: "all", title: "All", productsCount: 3000 },
];

describe("internal links", () => {
  it("finds related collections, brand page first", () => {
    const r = relatedCollections(cols[0], cols).map((c) => c.handle);
    expect(r[0]).toBe("maria-b");
    expect(r).toContain("maria-b-chiffon");
    expect(r).not.toContain("maria-b-velvet");
    expect(r).not.toContain("all");
  });

  it("adds and replaces the block", () => {
    const once = withRelatedBlock("<p>Intro</p>", [{ handle: "maria-b", title: "Maria B" }]);
    expect(once).toContain('<a href="/collections/maria-b">Maria B</a>');
    expect(hasRelatedBlock(once)).toBe(true);
    const twice = withRelatedBlock(once, [{ handle: "lawn", title: "Lawn & More" }]);
    expect(twice.match(/kss-related/g)?.length).toBe(1);
    expect(twice).toContain("Lawn &amp; More");
    expect(withRelatedBlock(twice, [])).toBe("<p>Intro</p>");
  });

  it("reads collection links from nested menus", () => {
    const h = menuCollectionHandles([{ url: "/collections/Maria-B", items: [{ url: "https://kapraye.com/collections/lawn?x=1" }] }, { url: "/pages/about" }]);
    expect([...h].sort()).toEqual(["lawn", "maria-b"]);
  });
});
