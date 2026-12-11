import { describe, expect, it } from "vitest";
import { cleanTitle, extractProductFacts, htmlToText, runTogetherCount, splitRunTogether, trimTo, unsupportedFacts } from "../app/lib/seo/text";

describe("text helpers", () => {
  it("splits run-together spec text", () => {
    expect(splitRunTogether("Shirt Length: 40 InchesDyed Trouser")).toBe("Shirt Length: 40 Inches Dyed Trouser");
    expect(splitRunTogether("Embroidered LawnShirt:3.5m")).toBe("Embroidered Lawn Shirt: 3.5m");
  });
  it("counts joins", () => {
    expect(runTogetherCount("40 InchesDyed TrouserFabric: Lawn")).toBe(2);
    expect(runTogetherCount("A normal sentence about a dress.")).toBe(0);
  });
  it("cleans noisy titles", () => {
    expect(cleanTitle("Gul Ahmed || Lawn 3pc || SS-24")).toBe("Gul Ahmed - Lawn 3pc - SS-24");
    expect(cleanTitle("|| Maria B | Linen ||")).toBe("Maria B - Linen");
  });
  it("strips html", () => {
    expect(htmlToText("<p>Hello&nbsp;<b>there</b></p><p>Line 2</p>")).toBe("Hello there\nLine 2");
  });
  it("trims on a word boundary", () => {
    const t = trimTo("one two three four five six seven", 20);
    expect(t.length).toBeLessThanOrEqual(21);
    expect(t.endsWith(".")).toBe(true);
    expect(t).toBe("one two three four.");
  });
  it("extracts product facts", () => {
    const f = extractProductFacts({
      title: "Ayzel || Embroidered Lawn 3 Piece || AZ-12",
      vendor: "Ayzel",
      productType: "Summer Collection",
      text: "Shirt: Embroidered LawnDupatta: ChiffonTrouser: Dyed Cotton. Unstitched.",
    });
    expect(f.brand).toBe("Ayzel");
    expect(f.design).toBe("Embroidered Lawn 3 Piece - AZ-12");
    expect(f.fabric).toBe("Lawn");
    expect(f.stitch).toBe("Unstitched");
    expect(f.pieces).toBe("3-piece");
    expect(f.collection).toBe("Summer Collection");
  });
  it("flags facts the source does not support", () => {
    expect(unsupportedFacts("A silk 2-piece suit with free delivery", "Lawn 3 piece suit")).toEqual(["silk", "2-piece", "free delivery"]);
    expect(unsupportedFacts("A lawn 3-piece suit", "Lawn 3 piece suit")).toEqual([]);
  });
});

describe("design name", () => {
  it("drops a leading brand name", () => {
    expect(extractProductFacts({ title: "Maria B Linen Suit", vendor: "Maria B" }).design).toBe("Linen Suit");
  });
});
