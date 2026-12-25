// Google Search Console: sign-in (OAuth 2.0, offline access), token refresh and the Search Console API.
// Needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env (see DEPLOY.md, "Google Search Console").
import { randomBytes } from "node:crypto";
import db from "../../db.server";
import { decrypt, encrypt } from "../crypto.server";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const API = "https://www.googleapis.com/webmasters/v3";
const SCOPES = ["openid", "email", "https://www.googleapis.com/auth/webmasters.readonly"];
const STATE_TTL_MS = 15 * 60_000;

export class GoogleError extends Error {
  constructor(message: string, readonly reconnect = false) {
    super(message);
  }
}

export function googleConfigured(): boolean {
  return !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

/** The callback address registered in Google Cloud, e.g. https://seo.allcoursesfree.net/google/callback */
export function redirectUri(): string {
  return `${(process.env.SHOPIFY_APP_URL || "").replace(/\/+$/, "")}/google/callback`;
}

/** Starts a sign-in for a store: a one-time state value and Google's consent URL. */
export async function startSignIn(shop: string): Promise<string> {
  if (!googleConfigured()) throw new GoogleError("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not set on the server.");
  await db.oAuthState.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - STATE_TTL_MS) } } });
  const state = randomBytes(24).toString("hex");
  await db.oAuthState.create({ data: { state, shop } });
  const q = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!,
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent", // always return a refresh token
    include_granted_scopes: "true",
    state,
  });
  return `${AUTH_URL}?${q}`;
}

async function tokenRequest(params: Record<string, string>) {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID || "",
      client_secret: process.env.GOOGLE_CLIENT_SECRET || "",
      ...params,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as any;
  if (!res.ok) {
    const reconnect = data.error === "invalid_grant";
    throw new GoogleError(`Google sign-in failed: ${data.error_description || data.error || `HTTP ${res.status}`}`, reconnect);
  }
  return data;
}

function emailFromIdToken(idToken: string | undefined): string | null {
  if (!idToken) return null;
  try {
    const payload = JSON.parse(Buffer.from(idToken.split(".")[1], "base64url").toString("utf8"));
    return typeof payload.email === "string" ? payload.email : null;
  } catch {
    return null;
  }
}

/** Finishes a sign-in from the callback. Returns the store it belongs to. */
export async function finishSignIn(state: string, code: string): Promise<{ shop: string; email: string | null }> {
  const row = await db.oAuthState.findUnique({ where: { state } });
  if (!row || row.createdAt.getTime() < Date.now() - STATE_TTL_MS) {
    throw new GoogleError("This sign-in link has expired. Go back to the app and click Connect again.");
  }
  await db.oAuthState.delete({ where: { state } });
  const t = await tokenRequest({ code, grant_type: "authorization_code", redirect_uri: redirectUri() });
  if (!t.refresh_token) throw new GoogleError("Google did not return a refresh token. Click Connect again.");
  if (!String(t.scope || "").includes("webmasters")) {
    throw new GoogleError("Search Console access was not granted. Click Connect again and tick the Search Console box.");
  }
  const email = emailFromIdToken(t.id_token);
  await db.googleConnection.upsert({
    where: { shop: row.shop },
    create: { shop: row.shop, email, refreshTokenEnc: encrypt(t.refresh_token) },
    update: { email, refreshTokenEnc: encrypt(t.refresh_token) },
  });
  tokens.set(row.shop, { token: t.access_token, until: Date.now() + (Number(t.expires_in) || 3600) * 1000 - 60_000 });
  return { shop: row.shop, email };
}

const tokens = new Map<string, { token: string; until: number }>();

async function accessToken(shop: string): Promise<string> {
  const cached = tokens.get(shop);
  if (cached && cached.until > Date.now()) return cached.token;
  const conn = await db.googleConnection.findUnique({ where: { shop } });
  if (!conn) throw new GoogleError("Search Console is not connected.", true);
  const t = await tokenRequest({ grant_type: "refresh_token", refresh_token: decrypt(conn.refreshTokenEnc) });
  tokens.set(shop, { token: t.access_token, until: Date.now() + (Number(t.expires_in) || 3600) * 1000 - 60_000 });
  return t.access_token;
}

async function api<T>(shop: string, path: string, body?: unknown): Promise<T> {
  const token = await accessToken(shop);
  const res = await fetch(path.startsWith("https://") ? path : `${API}${path}`, {
    method: body ? "POST" : "GET",
    headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = (await res.json().catch(() => ({}))) as any;
  if (!res.ok) {
    const msg = data?.error?.message || `HTTP ${res.status}`;
    if (res.status === 401) tokens.delete(shop);
    throw new GoogleError(`Search Console: ${msg}`, res.status === 401);
  }
  return data as T;
}

export interface Site {
  siteUrl: string;
  permissionLevel: string;
}

export async function listSites(shop: string): Promise<Site[]> {
  const d = await api<{ siteEntry?: Site[] }>(shop, "/sites");
  return (d.siteEntry || []).filter((s) => s.permissionLevel !== "siteUnverifiedUser");
}

/** Picks the property that best matches the store's domain: the domain property first, then https://. */
export function bestSite(sites: Site[], domain: string): string | null {
  const bare = domain.replace(/^www\./, "");
  const order = [`sc-domain:${bare}`, `https://${bare}/`, `https://www.${bare}/`, `http://${bare}/`, `http://www.${bare}/`];
  for (const want of order) if (sites.some((s) => s.siteUrl === want)) return want;
  return sites[0]?.siteUrl ?? null;
}

export interface Row {
  keys?: string[];
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface QueryOptions {
  startDate: string;
  endDate: string;
  dimensions?: ("date" | "query" | "page" | "country" | "device")[];
  rowLimit?: number;
  country?: string; // ISO 3166-1 alpha-3, e.g. "gbr"
  /** Raw Search Console filters (used instead of country when given). */
  filters?: { dimension: string; operator: string; expression: string }[];
}

export async function searchAnalytics(shop: string, siteUrl: string, o: QueryOptions): Promise<Row[]> {
  const body: any = {
    startDate: o.startDate,
    endDate: o.endDate,
    dimensions: o.dimensions || [],
    rowLimit: o.rowLimit || 1000,
    dataState: "all", // include the last 2 days, which Google marks as fresh/incomplete
  };
  if (o.filters?.length) body.dimensionFilterGroups = [{ groupType: "and", filters: o.filters }];
  else if (o.country) body.dimensionFilterGroups = [{ filters: [{ dimension: "country", operator: "equals", expression: o.country }] }];
  const d = await api<{ rows?: Row[] }>(shop, `/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`, body);
  return d.rows || [];
}

/** Sitemaps submitted for the property, with the number of errors Google found in each. */
export async function listSitemaps(shop: string, siteUrl: string): Promise<{ path: string; errors: number }[]> {
  const d = await api<{ sitemap?: { path: string; errors?: string | number }[] }>(shop, `/sites/${encodeURIComponent(siteUrl)}/sitemaps`);
  return (d.sitemap || []).map((s) => ({ path: s.path, errors: Number(s.errors) || 0 }));
}

/** The public origin of a property: sc-domain:kapraye.com -> https://kapraye.com */
export function siteOrigin(siteUrl: string): string {
  if (siteUrl.startsWith("sc-domain:")) return `https://${siteUrl.slice("sc-domain:".length)}`;
  return siteUrl.replace(/\/+$/, "");
}

export interface Inspection {
  verdict?: string;
  coverageState?: string;
  indexingState?: string;
  pageFetchState?: string;
  robotsTxtState?: string;
  googleCanonical?: string;
  userCanonical?: string;
  lastCrawlTime?: string;
}

/** URL Inspection API: Google's index status for one URL. Quota: 2,000 a day and 600 a minute per property. */
export async function inspectUrl(shop: string, siteUrl: string, url: string): Promise<Inspection> {
  const d = await api<any>(shop, "https://searchconsole.googleapis.com/v1/urlInspection/index:inspect", {
    inspectionUrl: url,
    siteUrl,
    languageCode: "en-GB",
  });
  return (d?.inspectionResult?.indexStatusResult || {}) as Inspection;
}

export async function disconnect(shop: string): Promise<void> {
  const conn = await db.googleConnection.findUnique({ where: { shop } });
  if (!conn) return;
  try {
    await fetch(`${REVOKE_URL}?token=${encodeURIComponent(decrypt(conn.refreshTokenEnc))}`, { method: "POST" });
  } catch {
    /* revoking is best effort; the token is deleted either way */
  }
  tokens.delete(shop);
  await db.googleConnection.delete({ where: { shop } });
}
