import { describe, expect, it } from "vitest";
import { TemplateProvider, fill } from "../app/lib/ai/template";
import type { ContentRequest } from "../app/lib/ai/types";

const req = (over: Partial<ContentRequest> = {}): ContentRequest => ({
  task: "metaDescription",
  resource: { type: "PRODUCT", title: "Ayzel || Embroidered Lawn 3 Piece", vendor: "Ayzel", productType: "Summer 24", text: "Embroidered LawnShirt. Unstitched." },
  store: { name: "Kapraye", market: "UK" },
  limits: { min: 70, max: 160 },
  ...over,
});

describe("template provider", () => {
  it("fills and tidies empty placeholders", () => {
    expect(fill("{design} by {brand}. {collection}.", { design: "X" })).toBe("X.");
    expect(fill("{design} by {brand} – {fabric} suit.", { design: "X", fabric: "lawn" })).toBe("X – lawn suit.");
  });
  it("writes a product meta description within limits", async () => {
    const out = await new TemplateProvider().generate(req());
    expect(out.text).toContain("Ayzel");
    expect(out.text).toContain("lawn unstitched 3-piece suit");
    expect(out.text.length).toBeLessThanOrEqual(161);
    expect(out.text).not.toContain("||");
  });
  it("writes titles, alt text and collection text", async () => {
    const p = new TemplateProvider();
    expect((await p.generate(req({ task: "seoTitle", limits: { min: 10, max: 70 } }))).text).toBe("Embroidered Lawn 3 Piece | Ayzel");
    const alt = (await p.generate(req({ task: "altText", limits: { min: 10, max: 125 }, resource: { ...req().resource, imageIndex: 2, imageCount: 4 } }))).text;
    expect(alt).toMatch(/view 2$/);
    const col = (await p.generate(req({ task: "metaDescription", resource: { type: "COLLECTION", title: "Lawn Collection", productsCount: 42 } }))).text;
    expect(col).toContain("42");
  });
});
