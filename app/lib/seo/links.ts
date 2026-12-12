// Internal link helpers: related collections and the "Related collections" block the app adds. Pure (unit tested).
import { tokens } from "./redirects";

export interface Col {
  id: number;
  handle: string;
  title: string;
  productsCount: number | null;
}

const GENERIC = new Set(["all", "frontpage", "home", "sale", "new-arrivals", "best-sellers", "featured"]);

/** Collections that share the most words with this one (brand, fabric, occasion), best first. */
export function relatedCollections(c: Col, all: Col[], limit = 4): Col[] {
  const mine = new Set(tokens(c.handle));
  if (!mine.size) return [];
  return all
    .filter((o) => o.id !== c.id && (o.productsCount ?? 0) > 0 && !GENERIC.has(o.handle))
    .map((o) => {
      const theirs = tokens(o.handle);
      let shared = 0;
      for (const t of theirs) if (mine.has(t)) shared++;
      const union = new Set([...theirs, ...mine]).size || 1;
      let score = shared / union;
      if (shared && shared === theirs.length) score += 0.2; // a broader collection, e.g. the brand page
      return { o, score };
    })
    .filter((x) => x.score >= 0.2)
    .sort((a, b) => b.score - a.score || (b.o.productsCount ?? 0) - (a.o.productsCount ?? 0))
    .slice(0, limit)
    .map((x) => x.o);
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const BLOCK = /<div class="kss-related"[^>]*>[\s\S]*?<\/div>/g;

/** The collection description with the app's related-links block added (an earlier block is replaced). */
export function withRelatedBlock(descriptionHtml: string | null, links: { handle: string; title: string }[]): string {
  const base = (descriptionHtml || "").replace(BLOCK, "").trimEnd();
  if (!links.length) return base;
  const a = links.map((l) => `<a href="/collections/${encodeURIComponent(l.handle)}">${esc(l.title)}</a>`).join(", ");
  return `${base}${base ? "\n" : ""}<div class="kss-related"><p>Related collections: ${a}</p></div>`;
}

export function hasRelatedBlock(descriptionHtml: string | null): boolean {
  return /<div class="kss-related"/.test(descriptionHtml || "");
}

/** Collection handles linked from navigation menu items (any depth). */
export function menuCollectionHandles(items: { url?: string | null; items?: any[] }[]): Set<string> {
  const out = new Set<string>();
  const walk = (list: any[]) => {
    for (const it of list || []) {
      const m = String(it.url || "").match(/\/collections\/([^/?#]+)/);
      if (m) out.add(decodeURIComponent(m[1]).toLowerCase());
      if (it.items?.length) walk(it.items);
    }
  };
  walk(items);
  return out;
}
