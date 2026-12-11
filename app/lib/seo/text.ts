// Text helpers shared by checks, the template provider and AI prompts. Pure functions (unit tested).

/** Strip HTML tags and decode the few entities Shopify descriptions commonly contain. */
export function htmlToText(html: string | null | undefined): string {
  if (!html) return "";
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&rsquo;|&lsquo;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}

/** Put spaces back into run-together spec text such as "34 InchesDyed" or "LawnShirt:". */
export function splitRunTogether(text: string): string {
  return text
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([a-zA-Z])(\d)/g, "$1 $2")
    .replace(/(\d)([a-zA-Z]{3,})/g, "$1 $2")
    .replace(/([:;,])(\S)/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim();
}

/** Count joins like "InchesDyed" (lower-case letter directly followed by an upper-case one). */
export function runTogetherCount(text: string): number {
  return (text.match(/[a-z]{2}[A-Z][a-z]/g) || []).length;
}

/** Clean noisy product titles: "Gul Ahmed || Lawn 3pc || SS-24" -> "Gul Ahmed - Lawn 3pc - SS-24". */
export function cleanTitle(title: string): string {
  return title
    .replace(/\s*\|{1,}\s*/g, " - ")
    .replace(/\s*[-–]\s*[-–]\s*/g, " - ")
    .replace(/\s+/g, " ")
    .replace(/^[\s-]+|[\s-]+$/g, "")
    .trim();
}

/** Trim to max characters on a word boundary, without a dangling separator. */
export function trimTo(text: string, max: number): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  let cut = t.slice(0, max + 1);
  const lastSpace = cut.lastIndexOf(" ");
  cut = lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : t.slice(0, max);
  return cut.replace(/[\s,;:–\-|&]+$/g, "").replace(/\.$/, "") + ".";
}

export function titleCase(s: string): string {
  return s.replace(/\w\S*/g, (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
}

const FABRICS = [
  "lawn", "chiffon", "cotton", "silk", "organza", "velvet", "khaddar", "khadar", "linen",
  "karandi", "jacquard", "net", "georgette", "cambric", "marina", "viscose", "crepe",
  "raw silk", "slub", "dobby", "pashmina", "wool", "cotton silk", "masoori", "tissue", "satin",
];

export interface ProductFacts {
  design: string;
  brand?: string;
  fabric?: string;
  stitch?: "Stitched" | "Unstitched" | "Ready to wear";
  pieces?: string; // "3-piece"
  collection?: string;
  colour?: string;
}

const COLOURS = [
  "black", "white", "red", "maroon", "pink", "blue", "navy", "green", "mint", "teal", "yellow",
  "mustard", "orange", "peach", "purple", "lilac", "grey", "beige", "cream", "ivory", "gold",
  "silver", "brown", "rust", "turquoise", "magenta", "off white", "sea green", "sky blue",
];

/** Pull the facts a meta description needs out of a product's title, vendor, type, tags and body text. */
export function extractProductFacts(input: {
  title: string;
  vendor?: string | null;
  productType?: string | null;
  tags?: string | null;
  text?: string | null;
}): ProductFacts {
  const body = splitRunTogether(input.text || "");
  const tags = (input.tags || "").toLowerCase();
  const hay = `${input.title} ${input.productType || ""} ${tags} ${body}`.toLowerCase();

  // Design: the title with brand, piece counts and separators removed.
  const parts = cleanTitle(input.title).split(" - ").map((p) => p.trim()).filter(Boolean);
  const brand = input.vendor?.trim() || undefined;
  let designParts = parts
    .filter((p) => !brand || p.toLowerCase() !== brand.toLowerCase())
    // "Maria B Linen Suit" by Maria B -> "Linen Suit"
    .map((p) => (brand && p.toLowerCase().startsWith(brand.toLowerCase() + " ") ? p.slice(brand.length).trim() : p));
  if (designParts.length > 2) designParts = designParts.slice(0, 2);
  const design = (designParts.join(" - ") || input.title).trim();

  // The fabric named first wins (title before body), so "Lawn shirt, chiffon dupatta" is a lawn suit.
  const firstFabric = (text: string) => {
    let best: { f: string; at: number } | undefined;
    for (const f of FABRICS) {
      const m = new RegExp(`\\b${f}\\b`, "i").exec(text);
      if (m && (!best || m.index < best.at || (m.index === best.at && f.length > best.f.length))) best = { f, at: m.index };
    }
    return best?.f;
  };
  const fabric = firstFabric(input.title) || firstFabric(body) || firstFabric(`${input.productType || ""} ${tags}`);

  let stitch: ProductFacts["stitch"];
  if (/\bun-?stitched\b/.test(hay)) stitch = "Unstitched";
  else if (/\bready[\s-]?to[\s-]?wear\b|\bpret\b|\brtw\b/.test(hay)) stitch = "Ready to wear";
  else if (/\bstitched\b/.test(hay)) stitch = "Stitched";

  const pm = hay.match(/\b([1-4])\s*-?\s*(?:pc|pcs|piece|pieces)\b/);
  const pieces = pm ? `${pm[1]}-piece` : undefined;

  const colour = COLOURS.find((c) => new RegExp(`\\b${c}\\b`).test(hay));

  return {
    design,
    brand,
    fabric: fabric ? titleCase(fabric) : undefined,
    stitch,
    pieces,
    collection: input.productType?.trim() || undefined,
    colour: colour ? titleCase(colour) : undefined,
  };
}

/** Facts mentioned in generated copy that are not in the source (used to reject AI hallucinations). */
export function unsupportedFacts(output: string, source: string): string[] {
  const out = output.toLowerCase();
  const src = splitRunTogether(source).toLowerCase();
  const problems: string[] = [];
  for (const f of FABRICS) {
    if (new RegExp(`\\b${f}\\b`).test(out) && !new RegExp(`\\b${f}\\b`).test(src)) problems.push(f);
  }
  const pm = out.match(/\b([1-4])\s*-?\s*(?:pc|pcs|piece|pieces)\b/);
  if (pm && !new RegExp(`\\b${pm[1]}\\s*-?\\s*(?:pc|pcs|piece|pieces)\\b`).test(src)) problems.push(`${pm[1]}-piece`);
  if (/\bun-?stitched\b/.test(out) && !/\bun-?stitched\b/.test(src)) problems.push("unstitched");
  if (/\bfree (?:delivery|shipping)\b/.test(out) && !/\bfree (?:delivery|shipping)\b/.test(src)) problems.push("free delivery");
  if (/\b\d{1,3}\s?% off\b|\bsale\b/.test(out) && !/\bsale\b|% off/.test(src)) problems.push("sale claim");
  return problems;
}

export async function sha256(text: string): Promise<string> {
  const { createHash } = await import("node:crypto");
  return createHash("sha256").update(text).digest("hex");
}
