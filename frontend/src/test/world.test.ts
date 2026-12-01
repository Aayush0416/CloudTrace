import { describe, expect, it } from "vitest";
import { CHAPTERS, buildWorld, cameraAt, chapterAt, clamp01, progressByAnchors, routePoint, smoothstep, stageAt } from "../features/landing/worldMath";

describe("scroll maths", () => {
  it("smoothstep eases between its edges and clamps outside them", () => {
    expect(smoothstep(0, 1, -5)).toBe(0);
    expect(smoothstep(0, 1, 5)).toBe(1);
    expect(smoothstep(0, 1, 0.5)).toBeCloseTo(0.5);
    expect(smoothstep(0.2, 0.4, 0.3)).toBeCloseTo(0.5);
  });
  it("maps each scroll fraction to its stage", () => {
    expect([0, 0.19, 0.2, 0.45, 0.6, 0.79, 0.8, 1].map(chapterAt)).toEqual([0, 0, 1, 2, 3, 3, 4, 4]);
  });
  it("stages are named after the page sections that carry them, with no numbering", () => {
    expect(CHAPTERS.map((c) => c.id)).toEqual(["overview", "discover", "connect", "prioritize", "fix"]);
    for (const c of CHAPTERS) expect(Object.keys(c)).not.toContain("n");
  });
  it("progress follows the real section positions, so each stage's text meets its own part of the world", () => {
    const anchors = [0, 700, 1500, 2100, 3000]; // uneven section heights on purpose
    const end = 3900;
    anchors.forEach((a, k) => expect(progressByAnchors(a, anchors, end)).toBeCloseTo(CHAPTERS[k].at, 6));
    expect(progressByAnchors(end, anchors, end)).toBe(1);
    expect(progressByAnchors(-50, anchors, end)).toBe(0);
    expect(progressByAnchors(99999, anchors, end)).toBe(1);
    let prev = -1;
    for (let y = 0; y <= 4000; y += 25) { const p = progressByAnchors(y, anchors, end); expect(p).toBeGreaterThanOrEqual(prev); prev = p; } // never goes backwards while scrolling down
    expect(chapterAt(progressByAnchors(1700, anchors, end))).toBe(2);
  });
  it("is safe on degenerate layouts", () => {
    expect(progressByAnchors(10, [], 100)).toBe(0);
    expect(progressByAnchors(10, [0], 0)).toBeGreaterThanOrEqual(0);
    expect(Number.isFinite(progressByAnchors(10, [0, 0, 0, 0, 0], 0))).toBe(true);
  });
  it("is a pure function of scroll: the same position always gives the same world (so scrolling back reverses it exactly)", () => {
    for (const p of [0, 0.13, 0.5, 0.77, 1]) {
      expect(stageAt(p)).toEqual(stageAt(p));
      expect(cameraAt(p)).toEqual(cameraAt(p));
    }
  });
  it("runs the stages in order: discover, connect, prioritize, then fix", () => {
    expect(stageAt(0)).toEqual({ discover: 0, connect: 0, prioritize: 0, fix: 0 });
    expect(stageAt(1)).toEqual({ discover: 1, connect: 1, prioritize: 1, fix: 1 });
    expect(stageAt(0.35).discover).toBe(1);
    expect(stageAt(0.35).connect).toBeLessThan(0.1);
    expect(stageAt(0.7).prioritize).toBeGreaterThan(0.5);
    expect(stageAt(0.7).fix).toBe(0); // the route is still lit when it is introduced
    expect(stageAt(0.9).fix).toBeGreaterThan(0.5);
  });
  it("camera starts at the hero keyframe and sits further back on a portrait screen", () => {
    expect(cameraAt(0).look).toEqual([1.5, 0, 0]);
    const wide = cameraAt(0.5), tall = cameraAt(0.5, true);
    const d = (c: typeof wide) => Math.hypot(c.pos[0] - c.look[0], c.pos[1] - c.look[1], c.pos[2] - c.look[2]);
    for (const p of [0, 0.25, 0.5, 0.75, 1]) for (const v of cameraAt(p).pos) expect(Number.isFinite(v)).toBe(true);
    expect(clamp01(2)).toBe(1);
    expect(d(tall)).not.toBeCloseTo(d(wide));
  });
});

describe("the world", () => {
  const w = buildWorld(7);
  const adj = new Set(w.edges.map(([a, b]) => `${a}-${b}`));
  it("is deterministic: the same seed gives the same world every visit", () => {
    expect(buildWorld(7)).toEqual(w);
    expect(buildWorld(8)).not.toEqual(w);
  });
  it("has a valid route from an entry point to a sensitive asset along real edges", () => {
    expect(w.entry).toContain(w.route[0]);
    expect(w.route[w.route.length - 1]).toBe(w.target);
    expect(w.nodes[w.target].layer).toBe(5);
    w.route.slice(1).forEach((b, i) => expect(adj.has(`${w.route[i]}-${b}`)).toBe(true));
  });
  it("funnels many routes through one choke point that sits on the lit route", () => {
    expect(w.route).toContain(w.choke);
    const inDeg = w.edges.filter(([, b]) => b === w.choke).length, outDeg = w.edges.filter(([a]) => a === w.choke).length;
    expect(inDeg).toBeGreaterThanOrEqual(4);
    expect(outDeg).toBeGreaterThanOrEqual(3);
    expect(inDeg + outDeg).toBeGreaterThan((w.edges.length / w.nodes.length) * 2);
  });
  it("has well-formed edges ordered left to right, so drawing them in reads as a sweep", () => {
    w.edges.forEach(([a, b]) => { expect(w.nodes[a]).toBeDefined(); expect(w.nodes[b]).toBeDefined(); expect(w.nodes[b].layer).toBe(w.nodes[a].layer + 1); });
    const layers = w.edges.map(([a]) => w.nodes[a].layer);
    expect(layers).toEqual([...layers].sort((x, y) => x - y));
    expect(new Set(w.edges.map(([a, b]) => `${a}-${b}`)).size).toBe(w.edges.length);
  });
  it("can be thinned for small screens and stays valid", () => {
    const s = buildWorld(7, [2, 4, 5, 5, 4, 2]);
    expect(s.nodes.length).toBeLessThan(w.nodes.length);
    expect(s.route[s.route.length - 1]).toBe(s.target);
  });
  it("routePoint walks the route from entry to target", () => {
    const a = routePoint(w, 0), b = routePoint(w, 1);
    expect(a).toEqual([w.nodes[w.route[0]].x, w.nodes[w.route[0]].y, w.nodes[w.route[0]].z]);
    expect(b).toEqual([w.nodes[w.target].x, w.nodes[w.target].y, w.nodes[w.target].z]);
    expect(routePoint(w, 5)).toEqual(b); // clamped
  });
});
