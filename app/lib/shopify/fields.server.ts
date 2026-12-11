// Read and write the SEO fields the app manages. Every write is preceded by a read so it can be undone.
import { assertNoUserErrors, gql, type AdminApi } from "./admin.server";

export type Field = "SEO_DESCRIPTION" | "SEO_TITLE" | "IMAGE_ALT" | "COLLECTION_INTRO" | "SEO_HIDDEN";
export type RType = "PRODUCT" | "COLLECTION" | "PAGE";

const READ_SEO = `#graphql
  query ReadSeo($id: ID!) {
    node(id: $id) {
      ... on Product { seo { title description } }
      ... on Collection { seo { title description } descriptionHtml }
      ... on Page {
        seoTitle: metafield(namespace: "global", key: "title_tag") { value }
        seoDesc: metafield(namespace: "global", key: "description_tag") { value }
      }
      ... on HasMetafields { hidden: metafield(namespace: "seo", key: "hidden") { value } }
    }
  }`;

const READ_ALT = `#graphql
  query ReadAlt($id: ID!) { node(id: $id) { ... on MediaImage { alt } } }`;

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export async function readField(admin: AdminApi, type: RType, gid: string, field: Field, target?: string | null): Promise<string | null> {
  if (field === "IMAGE_ALT") {
    const d = await gql(admin, READ_ALT, { id: target });
    return d.node?.alt ?? null;
  }
  const d = await gql(admin, READ_SEO, { id: gid });
  const n = d.node;
  if (!n) throw new Error(`${gid} no longer exists`);
  switch (field) {
    case "SEO_DESCRIPTION":
      return type === "PAGE" ? n.seoDesc?.value ?? null : n.seo?.description ?? null;
    case "SEO_TITLE":
      return type === "PAGE" ? n.seoTitle?.value ?? null : n.seo?.title ?? null;
    case "COLLECTION_INTRO":
      return n.descriptionHtml ?? "";
    case "SEO_HIDDEN":
      return n.hidden?.value ?? null;
  }
}

async function setMetafield(admin: AdminApi, ownerId: string, namespace: string, key: string, type: string, value: string | null) {
  if (value === null || value === "") {
    const d = await gql(
      admin,
      `#graphql
      mutation Del($m: [MetafieldIdentifierInput!]!) { metafieldsDelete(metafields: $m) { deletedMetafields { key } userErrors { field message } } }`,
      { m: [{ ownerId, namespace, key }] },
    );
    assertNoUserErrors(d.metafieldsDelete, "metafieldsDelete");
    return;
  }
  const d = await gql(
    admin,
    `#graphql
    mutation Set($m: [MetafieldsSetInput!]!) { metafieldsSet(metafields: $m) { metafields { id } userErrors { field message } } }`,
    { m: [{ ownerId, namespace, key, type, value }] },
  );
  assertNoUserErrors(d.metafieldsSet, "metafieldsSet");
}

/** Write a value. `value` null clears the field (used by undo). */
export async function writeField(admin: AdminApi, type: RType, gid: string, field: Field, target: string | null | undefined, value: string | null) {
  if (field === "IMAGE_ALT") {
    const d = await gql(
      admin,
      `#graphql
      mutation Alt($files: [FileUpdateInput!]!) { fileUpdate(files: $files) { files { id } userErrors { field message } } }`,
      { files: [{ id: target, alt: value ?? "" }] },
    );
    assertNoUserErrors(d.fileUpdate, "fileUpdate");
    return;
  }
  if (field === "SEO_HIDDEN") {
    await setMetafield(admin, gid, "seo", "hidden", "number_integer", value);
    return;
  }
  if (type === "PAGE") {
    const key = field === "SEO_TITLE" ? "title_tag" : "description_tag";
    if (field === "COLLECTION_INTRO") throw new Error("Intro text is only for collections");
    await setMetafield(admin, gid, "global", key, "single_line_text_field", value);
    return;
  }
  if (field === "COLLECTION_INTRO") {
    const d = await gql(
      admin,
      `#graphql
      mutation Intro($input: CollectionInput!) { collectionUpdate(input: $input) { collection { id } userErrors { field message } } }`,
      { input: { id: gid, descriptionHtml: value ?? "" } },
    );
    assertNoUserErrors(d.collectionUpdate, "collectionUpdate");
    return;
  }
  const seo = field === "SEO_TITLE" ? { title: value ?? "" } : { description: value ?? "" };
  if (type === "PRODUCT") {
    const d = await gql(
      admin,
      `#graphql
      mutation P($product: ProductUpdateInput!) { productUpdate(product: $product) { product { id } userErrors { field message } } }`,
      { product: { id: gid, seo } },
    );
    assertNoUserErrors(d.productUpdate, "productUpdate");
  } else {
    const d = await gql(
      admin,
      `#graphql
      mutation C($input: CollectionInput!) { collectionUpdate(input: $input) { collection { id } userErrors { field message } } }`,
      { input: { id: gid, seo } },
    );
    assertNoUserErrors(d.collectionUpdate, "collectionUpdate");
  }
}

/** What to write for a suggestion, given the current value (intro text is put above any existing description). */
export function valueToWrite(field: Field, suggestion: string, current: string | null): string {
  if (field === "COLLECTION_INTRO") return `<p>${escapeHtml(suggestion)}</p>${current || ""}`;
  return suggestion;
}
