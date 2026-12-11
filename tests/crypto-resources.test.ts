import { describe, expect, it, beforeAll } from "vitest";
import { decrypt, encrypt, last4 } from "../app/lib/crypto.server";
import { parseCollectionsJsonl, parseProductsJsonl, normalisePage } from "../app/lib/shopify/resources";

beforeAll(() => {
  process.env.APP_ENCRYPTION_KEY = "a".repeat(64);
});

describe("crypto", () => {
  it("round-trips and hides the key", () => {
    const enc = encrypt("sk-secret-1234");
    expect(enc).not.toContain("secret");
    expect(decrypt(enc)).toBe("sk-secret-1234");
    expect(last4("sk-secret-1234")).toBe("1234");
  });
  it("rejects tampered values", () => {
    const parts = encrypt("abc").split(":");
    parts[3] = Buffer.from("xyz").toString("base64");
    expect(() => decrypt(parts.join(":"))).toThrow();
  });
});

describe("bulk JSONL parsing", () => {
  it("joins media lines to their product", () => {
    const lines = [
      JSON.stringify({ id: "gid://shopify/Product/1", handle: "a", title: "A || B", status: "ACTIVE", vendor: "V", productType: "T", tags: ["x", "y"], descriptionHtml: "<p>Lawn</p>", seo: { title: null, description: "D" }, hidden: null }),
      JSON.stringify({ id: "gid://shopify/MediaImage/9", alt: "", image: { url: "https://cdn/x.jpg" }, __parentId: "gid://shopify/Product/1" }),
      JSON.stringify({ id: "gid://shopify/MediaImage/10", alt: "Nice", image: { url: "https://cdn/y.jpg" }, __parentId: "gid://shopify/Product/1" }),
      JSON.stringify({ __parentId: "gid://shopify/Product/1" }), // a video: no MediaImage fields
      "",
    ];
    const [p] = parseProductsJsonl(lines);
    expect(p).toMatchObject({ type: "PRODUCT", title: "A || B", tags: "x, y", bodyText: "Lawn", seoDescription: "D", imagesTotal: 2, imagesNoAlt: 1, seoHidden: false });
  });
  it("reads collections and pages", () => {
    const [c] = parseCollectionsJsonl([JSON.stringify({ id: "gid://shopify/Collection/5", handle: "c", title: "C", descriptionHtml: "", seo: {}, productsCount: { count: 0 }, hidden: { value: "1" } })]);
    expect(c).toMatchObject({ productsCount: 0, seoHidden: true });
    expect(normalisePage({ id: "gid://shopify/Page/1", handle: "p", title: "P", body: "", isPublished: false })).toMatchObject({ status: "DRAFT" });
  });
});
