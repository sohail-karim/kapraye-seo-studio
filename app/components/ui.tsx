import type { ReactNode } from "react";
import { ISSUE_CODES, type IssueCode } from "../lib/seo/checks";

export function ProgressBar({ value, total }: { value: number; total: number }) {
  const pct = total > 0 ? Math.min(100, Math.round((value / total) * 100)) : 0;
  return (
    <div style={{ background: "#e3e3e3", borderRadius: 4, height: 8, overflow: "hidden" }} aria-label={`${pct}%`}>
      <div style={{ width: `${pct}%`, background: "#29845a", height: "100%", transition: "width .4s" }} />
    </div>
  );
}

export function SeverityBadge({ severity }: { severity: string }) {
  const tone = severity === "high" ? "critical" : severity === "medium" ? "warning" : "neutral";
  return <s-badge tone={tone}>{severity === "high" ? "High" : severity === "medium" ? "Medium" : "Low"}</s-badge>;
}

export function issueLabel(code: string) {
  return ISSUE_CODES[code as IssueCode]?.label ?? code;
}

export const FIELD_LABEL: Record<string, string> = {
  SEO_DESCRIPTION: "Meta description",
  SEO_TITLE: "SEO title",
  IMAGE_ALT: "Image alt text",
  COLLECTION_INTRO: "Collection intro",
  SEO_HIDDEN: "Hide from search",
};

export function ProviderBadge({ provider }: { provider: string }) {
  if (provider === "template") return <s-badge>Template</s-badge>;
  if (provider === "rule") return <s-badge>Rule</s-badge>;
  if (provider === "undo") return <s-badge tone="warning">Undo</s-badge>;
  return <s-badge tone="info">{provider}</s-badge>;
}

export function Muted({ children }: { children: ReactNode }) {
  return <s-text color="subdued">{children}</s-text>;
}

export function shortDate(d: string | Date | null | undefined) {
  if (!d) return "never";
  const date = typeof d === "string" ? new Date(d) : d;
  return date.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function adminUrl(gid: string) {
  const id = gid.split("/").pop();
  if (gid.includes("/Product/")) return `shopify://admin/products/${id}`;
  if (gid.includes("/Collection/")) return `shopify://admin/collections/${id}`;
  if (gid.includes("/Page/")) return `shopify://admin/pages/${id}`;
  return "shopify://admin";
}
