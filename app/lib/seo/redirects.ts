// Redirect helpers: turn a store URL into a path, and suggest where a broken URL should go. Pure (unit tested).

const STOP = new Set([
  "the", "and", "for", "with", "by", "in", "of", "a", "an", "new", "sale", "pc", "pcs", "piece", "pieces", "suit", "suits",
  "unstitched", "stitched", "ready", "to", "wear", "rtw", "collection", "dress", "dresses", "copy", "edition", "vol", "volume",
]);

export function tokens(handle: string): string[] {
  return handle
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1 && !STOP.has(t) && !/^\d+$/.test(t));
}

/** https://kapraye.com/en-us/products/x?variant=1 -> /products/x (market prefixes like /en-us are dropped). */
export function storePath(url: string): string | null {
  let p: string;
  try {
    p = new URL(url, "https://example.com").pathname;
  } catch {
    return null;
  }
  p = p.replace(/^\/[a-z]{2}(-[a-z]{2})?(?=\/(products|collections|pages)\/)/i, "");
  const m = p.match(/^\/(products|collections|pages)\/([^/]+)\/?$/);
  return m ? `/${m[1]}/${decodeURIComponent(m[2]).toLowerCase()}` : null;
}

export interface Target {
  type: string; // PRODUCT | COLLECTION | PAGE
  handle: string;
  title: string;
}

export interface Suggestion {
  path: string;
  title: string;
  type: string;
  score: number; // 0..1
}

const PATH = { PRODUCT: "products", COLLECTION: "collections", PAGE: "pages" } as Record<string, string>;

/**
 * Best places to send a broken URL: live products and collections that share the most words with it.
 * A brand collection ("maria-b") beats a random product with one shared word, so collections get a bonus
 * when all their words appear in the old URL.
 */
export function suggestTargets(path: string, live: Target[], limit = 3): Suggestion[] {
  const handle = path.split("/").pop() || "";
  const want = new Set(tokens(handle));
  if (!want.size) return [];
  const scored: Suggestion[] = [];
  for (const t of live) {
    const have = tokens(t.handle);
    if (!have.length) continue;
    let shared = 0;
    for (const w of have) if (want.has(w)) shared++;
    if (!shared) continue;
    const union = new Set([...have, ...want]).size;
    let score = shared / union;
    if (t.type === "COLLECTION" && shared === have.length) score = Math.max(score, 0.35 + 0.1 * Math.min(shared, 3));
    if (t.type === "PAGE") score *= 0.5;
    scored.push({ path: `/${PATH[t.type]}/${t.handle}`, title: t.title, type: t.type, score: Math.round(score * 100) / 100 });
  }
  return scored.sort((a, b) => b.score - a.score || a.path.length - b.path.length).slice(0, limit);
}
