import { describe, expect, it } from "vitest";
import { gradeOf, postureScore } from "../lib/posture";

describe("posture score", () => {
  it("is 100 with no attack paths and follows the documented penalties", () => {
    expect(postureScore({})).toBe(100);
    expect(postureScore({ critical: 2, high: 3 })).toBe(100 - 24 - 18);
    expect(postureScore({ medium: 5, low: 4 })).toBe(100 - 10 - 2);
    expect(postureScore({ info: 50 })).toBe(100); // informational paths cost nothing
  });
  it("never leaves 0 to 100", () => {
    expect(postureScore({ critical: 99 })).toBe(0);
    expect(postureScore({ critical: -5 })).toBe(100);
  });
  it("only improves when paths are removed, and critical paths matter most", () => {
    const base = postureScore({ critical: 2, high: 4, medium: 6 });
    expect(postureScore({ critical: 1, high: 4, medium: 6 })).toBeGreaterThan(base);
    expect(postureScore({ critical: 2, high: 3, medium: 6 })).toBeGreaterThan(base);
    expect(postureScore({ critical: 1 })).toBeLessThan(postureScore({ high: 1 }));
  });
  it("maps scores to grades at the boundaries", () => {
    expect([100, 90, 89, 80, 79, 65, 64, 50, 49, 0].map(gradeOf)).toEqual(["A", "A", "B", "B", "C", "C", "D", "D", "F", "F"]);
  });
});
