import { readFileSync } from "fs";
import { resolve } from "path";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../features/landing/ScrollWorld", () => ({ default: ({ reduced }: { reduced: boolean }) => <div data-testid="world" data-reduced={String(reduced)} /> }));

import Landing, { AWS_FACTS } from "../features/landing/Landing";
import { CountUp, Marquee } from "../features/landing/parts";
import { PATHS, ROWS, STATS } from "../features/landing/panels";
import { PrefsProvider } from "../lib/prefs";

const infra = (p: string) => JSON.parse(readFileSync(resolve(process.cwd(), "../infra", p), "utf8")); // vitest runs from frontend/
const setup = (prefs: object = {}) => { localStorage.setItem("ct_prefs", JSON.stringify(prefs)); };
const wrap = (ui: JSX.Element) => render(<PrefsProvider><MemoryRouter>{ui}</MemoryRouter></PrefsProvider>);

beforeEach(() => { localStorage.clear(); document.documentElement.removeAttribute("data-motion"); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); }); // a failing test must not leak fake timers or stubs into the next

describe("landing page", () => {
  it("has one h1, clear calls to action and every section", () => {
    setup({ reduceMotion: true });
    wrap(<Landing />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("See the route before they do.");
    expect(screen.getAllByRole("link", { name: /Create an account/ })[0].getAttribute("href")).toBe("/register");
    expect(screen.getAllByRole("link", { name: "Sign in" })[0].getAttribute("href")).toBe("/login");
    for (const id of ["overview", "product", "discover", "connect", "prioritize", "fix", "graph", "aws", "features", "faq"]) expect(document.getElementById(id), id).toBeTruthy();
  });
  it("has no chapter numbering and no sample or illustrative placeholders", () => {
    setup({ reduceMotion: true });
    wrap(<Landing />);
    const text = document.body.textContent ?? "";
    expect(text).not.toMatch(/Chapter\s*\d/i);
    expect(text).not.toMatch(/\b0[0-7]\s*[—-]?\s*(overview|discover|connect|prioritize|fix)/i);
    expect(text).not.toMatch(/illustrative/i);
  });
  it("has a story progress rail with named stages and no numbers", () => {
    setup({ reduceMotion: true });
    wrap(<Landing />);
    const rail = screen.getByRole("navigation", { name: "Story" });
    const links = rail.querySelectorAll("a");
    expect([...links].map((a) => a.textContent)).toEqual(["Overview", "Discover", "Connect", "Prioritize", "Fix"]);
    expect(rail.querySelector('a[aria-current="step"]')?.getAttribute("href")).toBe("#overview");
  });
  it("brings back the 3D world, the animated wordmark and the scroll cue, all hidden from assistive technology", () => {
    setup({});
    const { container } = wrap(<Landing />);
    expect(screen.getByTestId("world").getAttribute("data-reduced")).toBe("false");
    expect(screen.getByTestId("world").closest(".fixed")).toBeTruthy(); // one persistent layer behind the page
    const wm = container.querySelector(".wordmark")!;
    expect(wm.textContent).toBe("CloudTrace");
    expect(wm.closest('[aria-hidden="true"]')).toBeTruthy();
    expect(container.querySelectorAll(".wordmark .ch")).toHaveLength(10);
    expect(container.querySelector(".scroll-cue")).toBeTruthy();
    expect(container.querySelector(".spotlight")).toBeTruthy();
  });
  it("hands the 3D world the reduced-motion setting", () => {
    setup({ reduceMotion: true });
    wrap(<Landing />);
    expect(screen.getByTestId("world").getAttribute("data-reduced")).toBe("true");
  });
  it("the mouse drives the hero spotlight, but only a real mouse and never with reduced motion", () => {
    // jsdom has no PointerEvent, so build one that carries the pointer type the handler reads
    const move = (el: Element, type: string) => {
      const ev = new MouseEvent("pointermove", { bubbles: true, clientX: 300, clientY: 200 });
      Object.defineProperty(ev, "pointerType", { value: type });
      act(() => { el.dispatchEvent(ev); });
    };
    setup({});
    const first = wrap(<Landing />);
    const hero = document.getElementById("overview")!;
    move(hero, "touch");
    expect(hero.style.getPropertyValue("--spot-x")).toBe(""); // touch does not drag a spotlight around
    move(hero, "mouse");
    expect(hero.style.getPropertyValue("--spot-x")).toBe("300px");
    expect(hero.style.getPropertyValue("--spot-y")).toBe("200px");
    first.unmount();
    setup({ reduceMotion: true });
    wrap(<Landing />);
    const still = document.getElementById("overview")!;
    move(still, "mouse");
    expect(still.style.getPropertyValue("--spot-x")).toBe(""); // reduced motion: no pointer effects
  });
  it("is AWS only", () => {
    setup({ reduceMotion: true });
    wrap(<Landing />);
    expect(document.body.textContent).not.toMatch(/Azure|Google Cloud|GCP/i);
    expect(document.body.textContent).toMatch(/AWS/);
  });
  it("shows numbers that come from the real analysis of the bundled sample, not invented ones", () => {
    expect(STATS.paths).toBe(PATHS.length);
    expect(STATS.critical).toBe(PATHS.filter((p) => p.risk.severity === "critical").length);
    expect(STATS.resources).toBe(ROWS.length);
    expect(STATS.bySeverity.reduce((n, s) => n + s.value, 0)).toBe(PATHS.length);
    setup({ reduceMotion: true });
    wrap(<Landing />);
    expect(screen.getAllByText(String(STATS.paths)).length).toBeGreaterThan(0);
  });
  it("the page's permission count matches the policy customers actually deploy", () => {
    expect(infra("aws/cloudtrace-readonly-policy.json").Statement[0].Action).toHaveLength(AWS_FACTS.actions);
  });
  it("answers the security questions in an accessible disclosure list", () => {
    setup({ reduceMotion: true });
    wrap(<Landing />);
    const qs = document.querySelectorAll("#faq details > summary");
    expect(qs).toHaveLength(5);
    expect(document.getElementById("faq")!.textContent).toMatch(/explicit deny/i);
  });
  it("shows everything immediately with reduced motion (nothing waits to animate in)", () => {
    setup({ reduceMotion: true });
    const { container } = wrap(<Landing />);
    expect(container.querySelectorAll(".reveal:not(.in)")).toHaveLength(0);
  });
  it("uses the white band in the dark theme and the midnight band in the light theme", () => {
    setup({ theme: "dark", reduceMotion: true });
    const { container, unmount } = wrap(<Landing />);
    expect(container.querySelectorAll(".on-light").length).toBeGreaterThan(0);
    unmount();
    setup({ theme: "light", reduceMotion: true });
    const second = wrap(<Landing />);
    expect(second.container.querySelectorAll(".on-dark").length).toBeGreaterThan(0);
  });
});

describe("landing parts", () => {
  it("CountUp always exposes its final value to screen readers", () => {
    setup({ reduceMotion: true });
    wrap(<CountUp to={1380} />);
    expect(screen.getByText("1,380", { selector: ".sr-only" })).toBeTruthy();
  });
  it("CountUp counts up through intermediate values to its final value when motion is allowed", async () => {
    setup({});
    vi.stubGlobal("IntersectionObserver", class { cb: any; constructor(cb: any) { this.cb = cb; } observe() { this.cb([{ isIntersecting: true }]); } disconnect() {} });
    const queue: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => { queue.push(f); return queue.length; });
    vi.stubGlobal("cancelAnimationFrame", () => {});
    wrap(<CountUp to={200} />);
    const shown = () => Number(document.querySelector('[aria-hidden="true"]')!.textContent);
    const frame = (t: number) => act(async () => { queue.splice(0).forEach((f) => f(t)); });
    await frame(1000); // the first frame is the origin
    expect(shown()).toBe(0);
    await frame(1650);
    expect(shown()).toBeGreaterThan(100);
    expect(shown()).toBeLessThan(200);
    await frame(2400);
    expect(shown()).toBe(200);
  });
  it("CountUp never shows a negative number, even if the frame clock is behind the wall clock", async () => {
    setup({});
    vi.stubGlobal("IntersectionObserver", class { cb: any; constructor(cb: any) { this.cb = cb; } observe() { this.cb([{ isIntersecting: true }]); } disconnect() {} });
    vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => { setTimeout(() => f(performance.now() - 500), 0); return 1; });
    vi.stubGlobal("cancelAnimationFrame", () => {});
    wrap(<CountUp to={500} />);
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(document.querySelector('[aria-hidden="true"]')!.textContent).not.toMatch(/-/);
  });
  it("Marquee repeats its items for a seamless loop but hides the copy from assistive technology", () => {
    const { container } = render(<Marquee items={["A", "B"]} />);
    expect(container.querySelectorAll("li")).toHaveLength(4);
    expect(container.querySelectorAll('ul[aria-hidden="true"]')).toHaveLength(1);
  });
});
