import { describe, expect, it } from "vitest";
import { parsePageSpeed } from "../app/lib/google/pagespeed.server";

describe("pagespeed parser", () => {
  it("reads lab, field and opportunities", () => {
    const r = parsePageSpeed({
      lighthouseResult: {
        categories: { performance: { score: 0.43 } },
        audits: {
          "largest-contentful-paint": { numericValue: 5234.6 },
          "cumulative-layout-shift": { numericValue: 0.12 },
          "total-blocking-time": { numericValue: 610 },
          "first-contentful-paint": { numericValue: 1900 },
          "render-blocking-resources": { title: "Eliminate render-blocking resources", details: { type: "opportunity", overallSavingsMs: 900 } },
          "uses-webp-images": { title: "Serve images in modern formats", details: { type: "opportunity", overallSavingsMs: 2400 } },
          tiny: { title: "Tiny", details: { type: "opportunity", overallSavingsMs: 20 } },
        },
      },
      loadingExperience: {
        overall_category: "AVERAGE",
        metrics: { LARGEST_CONTENTFUL_PAINT_MS: { percentile: 3100 }, INTERACTION_TO_NEXT_PAINT: { percentile: 180 }, CUMULATIVE_LAYOUT_SHIFT_SCORE: { percentile: 8 } },
      },
    });
    expect(r.score).toBe(43);
    expect(r.lcpMs).toBe(5235);
    expect(r.fieldCls).toBeCloseTo(0.08);
    expect(r.opportunities.map((o) => o.savingsMs)).toEqual([2400, 900]);
  });
  it("copes with an empty reply", () => {
    expect(parsePageSpeed({}).score).toBeNull();
  });
});
