import { describe, expect, it } from "vitest";
import { buildAlerts, type AlertInput } from "../app/lib/report/alerts";
import { AUTO_CHECKS, isDue } from "../app/lib/jobs/schedule";

const t = (clicks: number, impressions: number) => ({ clicks, impressions, ctr: 0, position: 8 });
const quiet: AlertInput = { google: { now: t(100, 5000), before: t(110, 5200) }, sitemaps: [], coverage: [], keywords: [], failedChecks: [], workerMinutesAgo: 4 };
const ids = (d: Partial<AlertInput>) => buildAlerts({ ...quiet, ...d }).map((a) => a.id);

describe("needs attention", () => {
  it("is empty when all is well or Google is not connected", () => {
    expect(ids({})).toEqual([]);
    expect(ids({ google: null, sitemaps: null })).toEqual([]);
  });

  it("flags a real fall in clicks, harder when it halves, and ignores small numbers", () => {
    const [a] = buildAlerts({ ...quiet, google: { now: t(65, 5000), before: t(100, 5000) } });
    expect(a).toMatchObject({ id: "clicks", tone: "warning", title: "Google clicks fell 35% in a week" });
    expect(buildAlerts({ ...quiet, google: { now: t(40, 5000), before: t(100, 5000) } })[0].tone).toBe("critical");
    expect(ids({ google: { now: t(80, 5000), before: t(100, 5000) } })).toEqual([]);
    expect(ids({ google: { now: t(1, 100), before: t(9, 400) } })).toEqual([]);
  });

  it("flags a fall in impressions, a lost connection and sitemap errors", () => {
    expect(ids({ google: { now: t(100, 2000), before: t(100, 5000) } })).toEqual(["impressions"]);
    expect(ids({ google: { error: "expired" } })).toEqual(["google"]);
    expect(ids({ sitemaps: [{ path: "a.xml", errors: 0 }, { path: "b.xml", errors: 2 }] })).toEqual(["sitemap"]);
  });

  it("flags index problems and links to that status, leaving normal states alone", () => {
    const a = buildAlerts({
      ...quiet,
      coverage: [
        { state: "Submitted and indexed", count: 900 },
        { state: "Excluded by ‘noindex’ tag", count: 226 },
        { state: "Soft 404", count: 3 },
        { state: "Blocked by robots.txt", count: 1 },
        { state: null, count: 5 },
      ],
    });
    expect(a.map((x) => x.id)).toEqual(["blocked", "soft404"]);
    expect(a[0].title).toBe("Google is blocked from 1 page");
    expect(a[1].href).toBe("/app/index-status?state=Soft%20404");
  });

  it("flags keyword drops of 3 or more places with enough views in both weeks", () => {
    const k = (keyword: string, change: number | null, impressions = 50, prevImpressions = 50) => ({ keyword, position: 9, change, impressions, prevImpressions });
    const [a, ...rest] = buildAlerts({ ...quiet, keywords: [k("small", -1), k("fell", -4), k("rare", -9, 50, 3), k("rose", 5), k("new", null)] });
    expect(a.title).toBe("1 tracked keyword dropped 3 or more places");
    expect(a.detail).toBe("fell: now 9.0");
    expect(rest).toEqual([]);
  });

  it("flags a stopped worker first, then failed checks", () => {
    expect(ids({ workerMinutesAgo: null, failedChecks: [{ type: "SCAN", label: "Full store scan", message: "ACCESS_DENIED" }] })).toEqual(["worker", "failed-SCAN"]);
    expect(ids({ workerMinutesAgo: 45 })).toEqual(["worker"]);
  });
});

describe("automatic checks", () => {
  const now = Date.parse("2026-12-25T12:00:00Z");
  const ago = (h: number) => new Date(now - h * 3_600_000);
  it("runs when never run or past its interval, and never twice at once", () => {
    const week = AUTO_CHECKS[0].everyMs;
    expect(isDue(week, null, now)).toBe(true);
    expect(isDue(week, { createdAt: ago(24), active: false }, now)).toBe(false);
    expect(isDue(week, { createdAt: ago(24 * 7), active: false }, now)).toBe(true);
    expect(isDue(week, { createdAt: ago(24 * 9), active: true }, now)).toBe(false);
  });
});
