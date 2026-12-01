import { useEffect, useRef, useState, type CSSProperties, type ElementType, type ReactNode } from "react";
import { usePrefs } from "../../lib/prefs";

/** True once the element has entered the viewport. With reduced motion (or no IntersectionObserver) it is true straight away. */
export function useInView<T extends Element>(opts: IntersectionObserverInit = { threshold: 0.2 }) {
  const ref = useRef<T>(null);
  const { reducedMotion } = usePrefs();
  const [seen, setSeen] = useState(reducedMotion || typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (seen || !ref.current) return;
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) { setSeen(true); io.disconnect(); }
    }, opts);
    io.observe(ref.current);
    return () => io.disconnect();
  }, [seen]); // eslint-disable-line react-hooks/exhaustive-deps
  return [ref, seen] as const;
}

/** Fades and lifts its children into place when scrolled into view. `delay` staggers siblings. */
export function Reveal({ as, delay = 0, className = "", children }: { as?: ElementType; delay?: number; className?: string; children: ReactNode }) {
  const Tag = (as ?? "div") as ElementType;
  const [ref, seen] = useInView<HTMLElement>({ threshold: 0.15 });
  return (
    <Tag ref={ref} className={`reveal ${seen ? "in" : ""} ${className}`} style={{ "--d": `${delay}ms` } as CSSProperties}>
      {children}
    </Tag>
  );
}

const ease = (t: number) => 1 - Math.pow(1 - t, 3);
/** A number that counts up when it scrolls into view. The final value is always in the page for screen readers. */
export function CountUp({ to, prefix = "", suffix = "", className = "" }: { to: number; prefix?: string; suffix?: string; className?: string }) {
  const [ref, seen] = useInView<HTMLSpanElement>({ threshold: 0.6 });
  const { reducedMotion } = usePrefs();
  const [v, setV] = useState(reducedMotion ? to : 0);
  useEffect(() => {
    if (!seen || reducedMotion) { setV(to); return; }
    let raf = 0, t0 = -1;
    const dur = 1300;
    const step = (t: number) => {
      if (t0 < 0) t0 = t; // time from the first frame itself, so mixing clocks can never run the count backwards
      const k = Math.min(1, Math.max(0, (t - t0) / dur));
      setV(Math.round(to * ease(k)));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [seen, to, reducedMotion]);
  const final = `${prefix}${to.toLocaleString("en-US")}${suffix}`;
  return (
    <span ref={ref} className={`tabular-nums ${className}`}>
      <span className="sr-only">{final}</span>
      <span aria-hidden="true">{prefix}{v.toLocaleString("en-US")}{suffix}</span>
    </span>
  );
}

/** An endlessly scrolling row. The list is rendered twice so the loop is seamless; the copy is hidden from assistive technology. */
export function Marquee({ items }: { items: string[] }) {
  const row = (hidden: boolean) => (
    <ul aria-hidden={hidden || undefined} className="flex shrink-0 items-center gap-10 pr-10">
      {items.map((t) => (
        <li key={t} className="flex items-center gap-10 whitespace-nowrap text-[clamp(1.6rem,4vw,3rem)] font-semibold tracking-tight text-heading">
          {t}
          <span className="h-2 w-2 shrink-0 rounded-full bg-brand" />
        </li>
      ))}
    </ul>
  );
  return (
    <div className="overflow-hidden">
      <div className="marquee">{row(false)}{row(true)}</div>
    </div>
  );
}
