import { describe, expect, it } from "vitest";
import { change, dailySeries, opportunities, periods, resourceFromUrl, totals } from "../app/lib/google/report";
import { bestSite } from "../app/lib/google/gsc.server";

describe("search console report", () => {
  it("builds back-to-back periods ending yesterday", () => {
    const p = periods(7, new Date("2026-12-12T10:00:00Z"));
    expect(p.current).toEqual({ startDate: "2026-12-05", endDate: "2026-12-11" });
    expect(p.previous).toEqual({ startDate: "2026-11-28", endDate: "2026-12-04" });
  });

  it("weights position by impressions", () => {
    const t = totals([
      { clicks: 1, impressions: 100, ctr: 0.01, position: 2 },
      { clicks: 0, impressions: 300, ctr: 0, position: 10 },
    ]);
    expect(t.position).toBe(8);
    expect(t.ctr).toBeCloseTo(1 / 400);
    expect(change(12, 10)).toBeCloseTo(0.2);
    expect(change(5, 0)).toBeNull();
  });

  it("fills missing days with zeros", () => {
    const s = dailySeries([{ keys: ["2026-12-02"], clicks: 3, impressions: 9, ctr: 0, position: 1 }], "2026-12-01", "2026-12-03");
    expect(s.map((x) => x.clicks)).toEqual([0, 3, 0]);
  });

  it("finds quick wins in positions 4 to 20 only", () => {
    const o = opportunities([
      { keys: ["top"], clicks: 50, impressions: 500, ctr: 0.1, position: 1.5 },
      { keys: ["page one"], clicks: 2, impressions: 400, ctr: 0.005, position: 7 },
      { keys: ["page two"], clicks: 0, impressions: 300, ctr: 0, position: 14 },
      { keys: ["too few"], clicks: 0, impressions: 5, ctr: 0, position: 6 },
      { keys: ["too deep"], clicks: 0, impressions: 900, ctr: 0, position: 35 },
    ]);
    expect(o.map((x) => x.query)).toEqual(["page one", "page two"]);
  });

  it("maps store URLs to resources", () => {
    expect(resourceFromUrl("https://kapraye.com/en-us/products/red-lawn-suit")).toEqual({ type: "PRODUCT", handle: "red-lawn-suit" });
    expect(resourceFromUrl("https://kapraye.com/collections/maria-b/")).toEqual({ type: "COLLECTION", handle: "maria-b" });
    expect(resourceFromUrl("https://kapraye.com/")).toBeNull();
  });

  it("prefers the domain property", () => {
    const sites = [{ siteUrl: "https://kapraye.com/", permissionLevel: "siteOwner" }, { siteUrl: "sc-domain:kapraye.com", permissionLevel: "siteOwner" }];
    expect(bestSite(sites, "www.kapraye.com")).toBe("sc-domain:kapraye.com");
    expect(bestSite(sites.slice(0, 1), "kapraye.com")).toBe("https://kapraye.com/");
  });
});
