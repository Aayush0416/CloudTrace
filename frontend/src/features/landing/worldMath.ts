/**
 * The maths behind the landing page's scroll world. Pure functions, no WebGL, so they can be tested directly.
 * One normalised scroll value (0 to 1) conducts everything: camera, which nodes are visible, which edges are drawn,
 * which route is lit and when the fix removes it. Scrolling back reverses it exactly, because nothing is stateful.
 */
export const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** The story's stages and where each begins, as a share of the whole scroll. `id` is the page section that carries it. */
export const CHAPTERS = [
  { id: "overview", name: "Overview", at: 0 },
  { id: "discover", name: "Discover", at: 0.2 },
  { id: "connect", name: "Connect", at: 0.4 },
  { id: "prioritize", name: "Prioritize", at: 0.6 },
  { id: "fix", name: "Fix", at: 0.8 },
] as const;

export const chapterAt = (p: number) => {
  let i = 0;
  CHAPTERS.forEach((c, k) => {
    if (p >= c.at - 1e-9) i = k;
  });
  return i;
};

/**
 * Progress from where the stages really sit on the page. `anchors[k]` is the scrollTop at which stage k begins
 * (so each stage's text and its part of the world arrive together, however tall the sections are), and `end` is the
 * scrollTop at which the last stage completes. Between anchors the value moves linearly from one stage's start to the next.
 */
export function progressByAnchors(scrollTop: number, anchors: number[], end: number): number {
  const n = anchors.length;
  if (n === 0) return 0;
  const pts = [...anchors.map((a, k) => ({ x: a, p: CHAPTERS[k].at })), { x: Math.max(end, anchors[n - 1] + 1), p: 1 }];
  if (scrollTop <= pts[0].x) return 0;
  for (let k = 0; k < pts.length - 1; k++) {
    if (scrollTop <= pts[k + 1].x) {
      const span = pts[k + 1].x - pts[k].x || 1;
      return clamp01(pts[k].p + ((scrollTop - pts[k].x) / span) * (pts[k + 1].p - pts[k].p));
    }
  }
  return 1;
}

type V3 = [number, number, number];
const KEYS: { p: number; pos: V3; look: V3 }[] = [
  { p: 0, pos: [3, 1.6, 12], look: [1.5, 0, 0] }, // hero: the cloud, close enough to read as a network
  { p: 0.2, pos: [-6, 2.5, 12], look: [-2, 0, 0] }, // discover: glide in from the internet side
  { p: 0.4, pos: [4, 5.5, 11], look: [0, 0, 0] }, // connect: a high arc over the relationships
  { p: 0.6, pos: [-1, 1.2, 6], look: [3, 0, 0] }, // prioritize: follow the route
  { p: 0.8, pos: [8, 0.8, 5.5], look: [9, 0, 0] }, // arrive at the sensitive asset
  { p: 1, pos: [0, 2, 19], look: [0, 0, 0] }, // fix: pull back and let it settle
];
export function cameraAt(p: number, portrait = false): { pos: V3; look: V3 } {
  const x = clamp01(p);
  let i = 0;
  while (i < KEYS.length - 2 && x > KEYS[i + 1].p) i++;
  const a = KEYS[i], b = KEYS[i + 1];
  const t = smoothstep(a.p, b.p, x);
  const k = portrait ? 1.3 : 1.45; // a narrow field of view (no edge distortion) needs more distance; a portrait screen more still
  const mix = (u: V3, v: V3): V3 => [lerp(u[0], v[0], t), lerp(u[1], v[1], t), lerp(u[2], v[2], t)];
  const pos = mix(a.pos, b.pos), look = mix(a.look, b.look);
  return { pos: [look[0] + (pos[0] - look[0]) * k, look[1] + (pos[1] - look[1]) * k, look[2] + (pos[2] - look[2]) * k], look };
}

/** Everything the scene needs to know about a scroll position. Each value runs 0 to 1 within its stage. */
export function stageAt(p: number) {
  return {
    discover: smoothstep(0.12, 0.34, p), // nodes appear in a wave from the entry point
    connect: smoothstep(0.34, 0.56, p), // relationships are drawn in
    prioritize: smoothstep(0.56, 0.76, p), // one route lights up, the rest recede
    fix: smoothstep(0.78, 0.92, p), // the choke point is closed and the route dissolves
  };
}

/* ---------- the world itself ---------- */
export interface WNode { x: number; y: number; z: number; layer: number }
export interface World {
  nodes: WNode[];
  /** Edge endpoints as node indices, ordered by source layer so drawing them in reads left to right. */
  edges: [number, number][];
  /** Node indices from the entry to the sensitive asset. */
  route: number[];
  entry: number[];
  choke: number;
  target: number;
}
const mulberry = (seed: number) => () => {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** Deterministic layered graph: the same world every visit. Pass fewer nodes per layer for small screens. */
export function buildWorld(seed = 7, counts: number[] = [2, 5, 7, 7, 5, 3]): World {
  const rand = mulberry(seed);
  const nodes: WNode[] = [];
  const layers: number[][] = [];
  const X0 = -11, X1 = 11;
  counts.forEach((n, l) => {
    const ids: number[] = [];
    for (let k = 0; k < n; k++) {
      const spread = n === 1 ? 0 : (k / (n - 1) - 0.5) * 2;
      nodes.push({
        x: lerp(X0, X1, l / (counts.length - 1)) + (rand() - 0.5) * 0.9,
        y: spread * 3.2 + (rand() - 0.5) * 0.9,
        z: (rand() - 0.5) * 4.5,
        layer: l,
      });
      ids.push(nodes.length - 1);
    }
    layers.push(ids);
  });
  const last = counts.length - 1;
  const mid = (l: number) => layers[l][Math.floor(layers[l].length / 2)];
  const route = [layers[0][0], mid(1), mid(2), mid(3), mid(4), mid(last)];
  const choke = route[2], target = route[route.length - 1];
  const seen = new Set<string>(), edges: [number, number][] = [];
  const add = (a: number, b: number) => {
    const k = `${a}-${b}`;
    if (a !== b && !seen.has(k)) { seen.add(k); edges.push([a, b]); }
  };
  for (let l = 0; l < last; l++) {
    for (const a of layers[l]) {
      const near = [...layers[l + 1]].sort((u, v) => dist(nodes[a], nodes[u]) - dist(nodes[a], nodes[v]));
      add(a, near[0]);
      if (rand() > 0.35) add(a, near[1]);
      if (l === 1) add(a, choke); // many routes funnel through one point: closing it removes most of them
    }
    if (l === 2) for (const t of layers[3].slice(1, 6)) add(choke, t);
  }
  route.slice(1).forEach((b, i) => add(route[i], b));
  edges.sort((e, f) => nodes[e[0]].layer - nodes[f[0]].layer);
  return { nodes, edges, route, entry: layers[0], choke, target };
}
const dist = (a: WNode, b: WNode) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** Point at fraction u (0 to 1) along the route polyline. */
export function routePoint(w: World, u: number): V3 {
  const pts = w.route.map((i) => w.nodes[i]);
  const f = clamp01(u) * (pts.length - 1), i = Math.min(pts.length - 2, Math.floor(f)), t = f - i;
  return [lerp(pts[i].x, pts[i + 1].x, t), lerp(pts[i].y, pts[i + 1].y, t), lerp(pts[i].z, pts[i + 1].z, t)];
}
