import { readFileSync } from "fs";
import { resolve } from "path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(process.cwd(), "src/index.css"), "utf8"); // vitest runs from frontend/

/** Body of the first CSS rule whose selector starts with `sel` (braces balanced). */
const block = (sel: string) => {
  const i = css.indexOf(sel), j = css.indexOf("{", i);
  let d = 0;
  for (let k = j; k < css.length; k++) {
    if (css[k] === "{") d++;
    else if (css[k] === "}" && --d === 0) return css.slice(j + 1, k);
  }
  throw new Error(`no block for ${sel}`);
};
const vars = (b: string) => Object.fromEntries([...b.matchAll(/--color-([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
const dark = vars(block("@theme {")), light = vars(block(':root[data-theme="light"] {'));
const contexts = {
  "dark theme": dark,
  "light theme": light,
  "midnight area inside the light theme": { ...dark, ...vars(block(':root[data-theme="light"] .app-chrome')) },
  "white area inside the dark theme": { ...light, ...vars(block(':root:not([data-theme="light"]) .on-light')) },
};
const lum = (h: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

describe("palette: midnight black, pure white, lime green", () => {
  it("uses exactly the three brand colours as the base", () => {
    expect(dark.bg).toBe("#05070b"); // midnight black
    expect(dark.heading).toBe("#ffffff"); // pure white
    expect(dark.brand).toBe("#c5f82a"); // lime green
    expect(light.bg).toBe("#ffffff");
    expect(light.hero).toBe("#05070b"); // the light theme keeps midnight for its dark bands
    expect(light.brand).toBe("#c5f82a");
  });
  for (const [name, c] of Object.entries(contexts)) {
    it(`text is readable (WCAG AA) in the ${name}`, () => {
      const pairs: [string, string, number][] = [["fg", "bg", 4.5], ["heading", "bg", 4.5], ["muted", "bg", 4.5], ["muted", "panel", 4.5], ["muted", "raised", 4.5], ["muted", "canvas", 4.5], ["fg", "canvas", 4.5], ["accent", "canvas", 4.5], ["accent", "bg", 4.5], ["accent", "panel", 4.5], ["crit", "bg", 3], ["high", "bg", 3], ["ok", "bg", 3], ["low", "bg", 3], ["med", "bg", 3]];
      for (const [fg, bg, min] of pairs) expect(ratio(c[fg], c[bg]), `${fg} on ${bg}`).toBeGreaterThanOrEqual(min);
    });
  }
  it("the light theme is a soft canvas under white cards, with a white sidebar and top bar like the landing header", () => {
    expect(light.canvas).not.toBe(light.bg);
    expect(light.panel).toBe("#ffffff");
    expect(light.chrome).toBe("#ffffff");
    expect(dark.canvas).toBe(dark.bg);
  });
  it("uses one professional family (Inter) everywhere, with no decorative serif or italic faces", () => {
    expect(css).toMatch(/--font-sans:\s*"Inter Variable"/);
    expect(css).toMatch(/--font-display:\s*"Inter Variable"/);
    for (const banned of ["Fraunces", "Instrument Serif", "Space Grotesk", "Source Sans"]) expect(css).not.toContain(banned);
  });
  it("button text is readable on the lime fill in both themes", () => {
    expect(ratio(dark["on-brand"], dark.brand)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(light["on-brand"], light.brand)).toBeGreaterThanOrEqual(4.5);
  });
  it("lime is never used as text on white (it would be unreadable); the light theme uses a deep green instead", () => {
    expect(ratio("#c5f82a", "#ffffff")).toBeLessThan(2);
    expect(light.accent).not.toBe("#c5f82a");
    expect(ratio(light.accent, light.bg)).toBeGreaterThanOrEqual(4.5);
  });
});
