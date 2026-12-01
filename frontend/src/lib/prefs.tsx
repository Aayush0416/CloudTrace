import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { storage } from "./storage";

export type ThemeChoice = "dark" | "light" | "system";
export interface Prefs {
  theme: ThemeChoice;
  /** Table and list spacing. */
  density: "comfortable" | "compact";
  /** Turns off animated graph lines, transitions and the 3D scene motion. */
  reduceMotion: boolean;
  /** Direction the attack graph is drawn in when it first opens. */
  graphDir: "LR" | "TB";
  /** Where to land after signing in. */
  startPage: "home" | "projects";
}
export const DEFAULT_PREFS: Prefs = {
  theme: "dark",
  density: "comfortable",
  reduceMotion: false,
  graphDir: "LR",
  startPage: "home",
};
const KEY = "ct_prefs";

/** Reads saved preferences and keeps only valid values, so a stale or hand-edited entry can never break the UI. */
function load(): Prefs {
  try {
    const raw = JSON.parse(storage.get(KEY) ?? "{}");
    const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    const pick = <T extends string>(v: unknown, ok: readonly T[], d: T): T =>
      ok.includes(v as T) ? (v as T) : d;
    return {
      theme: pick(o.theme, ["dark", "light", "system"], DEFAULT_PREFS.theme),
      density: pick(o.density, ["comfortable", "compact"], DEFAULT_PREFS.density),
      reduceMotion: typeof o.reduceMotion === "boolean" ? o.reduceMotion : DEFAULT_PREFS.reduceMotion,
      graphDir: pick(o.graphDir, ["LR", "TB"], DEFAULT_PREFS.graphDir),
      startPage: pick(o.startPage, ["home", "projects"], DEFAULT_PREFS.startPage),
    };
  } catch {
    return DEFAULT_PREFS;
  }
}
const systemLight = () =>
  typeof matchMedia !== "undefined" &&
  matchMedia("(prefers-color-scheme: light)").matches;

interface Ctx {
  prefs: Prefs;
  /** "dark" or "light": what is actually shown (resolves "system"). */
  theme: "dark" | "light";
  /** True when the user asked for reduced motion here or in the operating system. */
  reducedMotion: boolean;
  /** True when the operating system asks for reduced motion (so the switch in Account settings is overridden). */
  systemReducedMotion: boolean;
  set: <K extends keyof Prefs>(key: K, value: Prefs[K]) => void;
  reset: () => void;
}
const PrefsContext = createContext<Ctx | null>(null);

export function PrefsProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState<Prefs>(load);
  const [sysLight, setSysLight] = useState(systemLight);
  const [sysReduce, setSysReduce] = useState(
    () =>
      typeof matchMedia !== "undefined" &&
      matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  useEffect(() => {
    const a = matchMedia("(prefers-color-scheme: light)"),
      b = matchMedia("(prefers-reduced-motion: reduce)");
    const ha = () => setSysLight(a.matches),
      hb = () => setSysReduce(b.matches);
    a.addEventListener("change", ha);
    b.addEventListener("change", hb);
    return () => {
      a.removeEventListener("change", ha);
      b.removeEventListener("change", hb);
    };
  }, []);
  const theme: "dark" | "light" =
    prefs.theme === "system" ? (sysLight ? "light" : "dark") : prefs.theme;
  const reducedMotion = prefs.reduceMotion || sysReduce;

  // Layout effect: the CSS variables must be updated before child effects (the 3D scene) read them.
  useLayoutEffect(() => {
    const el = document.documentElement;
    el.dataset.theme = theme;
    el.dataset.density = prefs.density;
    if (reducedMotion) el.dataset.motion = "reduce";
    else delete el.dataset.motion;
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", "#05070B");
    storage.set(KEY, JSON.stringify(prefs));
  }, [theme, prefs, reducedMotion]);

  const set = useCallback<Ctx["set"]>(
    (k, v) => setPrefs((p) => ({ ...p, [k]: v })),
    [],
  );
  const reset = useCallback(() => setPrefs(DEFAULT_PREFS), []);
  const value = useMemo(
    () => ({ prefs, theme, reducedMotion, systemReducedMotion: sysReduce, set, reset }),
    [prefs, theme, reducedMotion, sysReduce, set, reset],
  );
  return <PrefsContext.Provider value={value}>{children}</PrefsContext.Provider>;
}

export function usePrefs() {
  const c = useContext(PrefsContext);
  if (!c) throw new Error("usePrefs must be used inside PrefsProvider");
  return c;
}

function useMedia(q: string) {
  const [m, setM] = useState(
    () => typeof matchMedia !== "undefined" && matchMedia(q).matches,
  );
  useEffect(() => {
    const mq = matchMedia(q),
      h = () => setM(mq.matches);
    mq.addEventListener("change", h);
    setM(mq.matches);
    return () => mq.removeEventListener("change", h);
  }, [q]);
  return m;
}
/** True below the lg breakpoint (1024px): the layout switches to the phone and tablet arrangement. */
export const useIsMobile = () => useMedia("(max-width: 1023px)");
/** True below the md breakpoint (768px): the top bar hands search and the project picker to the menu drawer. */
export const useIsNarrow = () => useMedia("(max-width: 767px)");

/** Route a signed-in user lands on: Home, or Projects if chosen in account settings. */
export function useStartPath() {
  return usePrefs().prefs.startPage === "projects" ? "/projects" : "/home";
}
