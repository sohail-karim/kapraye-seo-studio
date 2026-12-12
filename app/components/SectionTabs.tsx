// Tabs shown at the top of grouped pages, so the app menu needs only 6 items:
// Dashboard, Fixes (Issues + Review), Google (Search Console, Keywords, Index status),
// Site health (Redirects, Page speed, Internal links), History, Settings.
import { Link, useLocation } from "react-router";

type Tab = { label: string; to: string; match: (path: string, search: URLSearchParams) => boolean };

const GROUPS: Tab[][] = [
  [
    { label: "Issues", to: "/app/issues", match: (p) => p.endsWith("/app/issues") },
    { label: "Ready to review", to: "/app/review", match: (p, s) => p.endsWith("/app/review") && !["APPLIED", "REJECTED", "APPROVED", "FAILED"].includes(s.get("status") || "") },
    { label: "Approved", to: "/app/review?status=APPROVED", match: (p, s) => p.endsWith("/app/review") && s.get("status") === "APPROVED" },
    { label: "Applied", to: "/app/review?status=APPLIED", match: (p, s) => p.endsWith("/app/review") && s.get("status") === "APPLIED" },
    { label: "Rejected", to: "/app/review?status=REJECTED", match: (p, s) => p.endsWith("/app/review") && (s.get("status") === "REJECTED" || s.get("status") === "FAILED") },
  ],
  [
    { label: "Search Console", to: "/app/search-console", match: (p) => p.endsWith("/app/search-console") },
    { label: "Keywords", to: "/app/keywords", match: (p) => p.endsWith("/app/keywords") },
    { label: "Index status", to: "/app/index-status", match: (p) => p.endsWith("/app/index-status") },
  ],
  [
    { label: "Redirects", to: "/app/redirects", match: (p) => p.endsWith("/app/redirects") },
    { label: "Page speed", to: "/app/speed", match: (p) => p.endsWith("/app/speed") },
    { label: "Internal links", to: "/app/links", match: (p) => p.endsWith("/app/links") },
  ],
];

export function SectionTabs({ counts }: { counts?: Record<string, number | null | undefined> }) {
  const { pathname, search } = useLocation();
  const params = new URLSearchParams(search);
  const group = GROUPS.find((g) => g.some((t) => t.match(pathname, params)));
  if (!group) return null;
  return (
    <nav aria-label="Section" style={{ display: "flex", flexWrap: "wrap", gap: 4, borderBottom: "1px solid #e3e3e3", marginBottom: 16 }}>
      {group.map((t) => {
        const active = t.match(pathname, params);
        const n = counts?.[t.label];
        return (
          <Link
            key={t.label}
            to={t.to}
            aria-current={active ? "page" : undefined}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              padding: "10px 12px",
              minHeight: 40,
              boxSizing: "border-box",
              fontSize: 13,
              fontWeight: active ? 600 : 400,
              color: active ? "#303030" : "#616161",
              textDecoration: "none",
              borderBottom: active ? "2px solid #303030" : "2px solid transparent",
              marginBottom: -1,
            }}
          >
            {t.label}
            {n ? (
              <span style={{ background: active ? "#ffd6a4" : "#ebebeb", color: active ? "#5e4200" : "#4a4a4a", borderRadius: 10, padding: "0 7px", fontSize: 11, fontWeight: 600 }}>
                {n.toLocaleString("en-GB")}
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}
