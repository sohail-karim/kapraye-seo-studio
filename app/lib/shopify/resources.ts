// GraphQL queries for reading store content, and normalisers from Shopify shapes to Resource rows. Normalisers are pure.
import { htmlToText } from "../seo/text";

export const PRODUCT_FIELDS = `
  id handle title status vendor productType tags descriptionHtml
  seo { title description }
  hidden: metafield(namespace: "seo", key: "hidden") { value }
`;
export const PRODUCT_MEDIA = `media { edges { node { ... on MediaImage { id alt image { url } } } } }`;

export const COLLECTION_FIELDS = `
  id handle title descriptionHtml
  seo { title description }
  productsCount { count }
  hidden: metafield(namespace: "seo", key: "hidden") { value }
`;

export const BULK_PRODUCTS = `{ products { edges { node { ${PRODUCT_FIELDS} ${PRODUCT_MEDIA} } } } }`;
export const BULK_COLLECTIONS = `{ collections { edges { node { ${COLLECTION_FIELDS} } } } }`;

export const PAGES_QUERY = `#graphql
  query Pages($after: String) {
    pages(first: 100, after: $after) {
      nodes {
        id handle title body isPublished
        seoTitle: metafield(namespace: "global", key: "title_tag") { value }
        seoDesc: metafield(namespace: "global", key: "description_tag") { value }
        hidden: metafield(namespace: "seo", key: "hidden") { value }
      }
      pageInfo { hasNextPage endCursor }
    }
  }`;

export const PRODUCT_QUERY = `#graphql
  query Product($id: ID!) { product(id: $id) { ${PRODUCT_FIELDS} media(first: 100) { edges { node { ... on MediaImage { id alt image { url } } } } } } }`;
export const COLLECTION_QUERY = `#graphql
  query Collection($id: ID!) { collection(id: $id) { ${COLLECTION_FIELDS} } }`;

export interface ResourceRow {
  type: "PRODUCT" | "COLLECTION" | "PAGE";
  gid: string;
  handle: string;
  title: string;
  status: string | null;
  seoTitle: string | null;
  seoDescription: string | null;
  bodyText: string | null;
  vendor: string | null;
  productType: string | null;
  tags: string | null;
  productsCount: number | null;
  seoHidden: boolean;
  imagesTotal: number;
  imagesNoAlt: number;
  images: { id: string; alt: string | null; url: string | null }[] | null;
}

const hiddenValue = (m: any) => !!m && m.value !== null && m.value !== "0" && m.value !== "" && m.value !== "false";
const cut = (s: string | null | undefined, n: number) => (s == null ? null : s.slice(0, n));

export function normaliseProduct(p: any, images: { id: string; alt: string | null; url: string | null }[]): ResourceRow {
  return {
    type: "PRODUCT",
    gid: p.id,
    handle: p.handle,
    title: cut(p.title, 512) || "",
    status: p.status ?? null,
    seoTitle: cut(p.seo?.title || null, 512),
    seoDescription: p.seo?.description || null,
    bodyText: htmlToText(p.descriptionHtml).slice(0, 60_000) || null,
    vendor: cut(p.vendor || null, 255),
    productType: cut(p.productType || null, 255),
    tags: Array.isArray(p.tags) ? p.tags.join(", ") : p.tags || null,
    productsCount: null,
    seoHidden: hiddenValue(p.hidden),
    imagesTotal: images.length,
    imagesNoAlt: images.filter((i) => !i.alt || !i.alt.trim()).length,
    images,
  };
}

export function normaliseCollection(c: any): ResourceRow {
  return {
    type: "COLLECTION",
    gid: c.id,
    handle: c.handle,
    title: cut(c.title, 512) || "",
    status: null,
    seoTitle: cut(c.seo?.title || null, 512),
    seoDescription: c.seo?.description || null,
    bodyText: htmlToText(c.descriptionHtml).slice(0, 60_000) || null,
    vendor: null,
    productType: null,
    tags: null,
    productsCount: c.productsCount?.count ?? 0,
    seoHidden: hiddenValue(c.hidden),
    imagesTotal: 0,
    imagesNoAlt: 0,
    images: null,
  };
}

export function normalisePage(p: any): ResourceRow {
  return {
    type: "PAGE",
    gid: p.id,
    handle: p.handle,
    title: cut(p.title, 512) || "",
    status: p.isPublished === false ? "DRAFT" : "ACTIVE",
    seoTitle: cut(p.seoTitle?.value || null, 512),
    seoDescription: p.seoDesc?.value || null,
    bodyText: htmlToText(p.body).slice(0, 60_000) || null,
    vendor: null,
    productType: null,
    tags: null,
    productsCount: null,
    seoHidden: hiddenValue(p.hidden),
    imagesTotal: 0,
    imagesNoAlt: 0,
    images: null,
  };
}

export function mediaImages(edges: any[] | undefined): { id: string; alt: string | null; url: string | null }[] {
  return (edges || [])
    .map((e) => e?.node)
    .filter((n) => n?.id && String(n.id).includes("MediaImage"))
    .map((n) => ({ id: n.id, alt: n.alt ?? null, url: n.image?.url ?? null }));
}

/**
 * Parse a bulk-operation JSONL export of products. Child media lines carry __parentId.
 * Returns one row per product.
 */
export function parseProductsJsonl(lines: Iterable<string>): ResourceRow[] {
  const products = new Map<string, any>();
  const images = new Map<string, { id: string; alt: string | null; url: string | null }[]>();
  for (const line of lines) {
    if (!line.trim()) continue;
    const obj = JSON.parse(line);
    if (obj.__parentId) {
      if (!obj.id || !String(obj.id).includes("MediaImage")) continue;
      const list = images.get(obj.__parentId) || [];
      list.push({ id: obj.id, alt: obj.alt ?? null, url: obj.image?.url ?? null });
      images.set(obj.__parentId, list);
    } else if (String(obj.id).includes("/Product/")) {
      products.set(obj.id, obj);
    }
  }
  return [...products.values()].map((p) => normaliseProduct(p, images.get(p.id) || []));
}

export function parseCollectionsJsonl(lines: Iterable<string>): ResourceRow[] {
  const out: ResourceRow[] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    const obj = JSON.parse(line);
    if (!obj.__parentId && String(obj.id).includes("/Collection/")) out.push(normaliseCollection(obj));
  }
  return out;
}
