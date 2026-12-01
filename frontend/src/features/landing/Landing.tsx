import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Bot, ChevronDown, Cloud, FlaskConical, GitBranch, Layers, ShieldAlert, Target, Waypoints, Wrench } from "lucide-react";
import { useIsMobile, usePrefs } from "../../lib/prefs";
import { useDocumentTitle } from "../../lib/useDocumentTitle";
import ThemeToggle from "../../components/ThemeToggle";
import { CountUp, Marquee, Reveal } from "./parts";
import { DashboardPreview, FixPanel, GraphPanel, InventoryPanel, PathsPanel, STATS } from "./panels";
import { CHAPTERS, chapterAt, progressByAnchors } from "./worldMath";
import type { WorldState } from "./ScrollWorld";

// the 3D world is its own chunk: the page text and the product panels appear first
const ScrollWorld = lazy(() => import("./ScrollWorld"));

/**
 * Number of read-only IAM actions in the role customers deploy. Mirrors infra/aws/cloudtrace-readonly-policy.json
 * (a test compares them), so the page cannot promise a different number than the file actually contains.
 */
export const AWS_FACTS = { actions: 22 } as const;

const STEPS = [
  { id: "discover", eyebrow: "Discover", title: "Every resource in your AWS account, found.", body: "A read-only IAM role lists your VPCs, instances, buckets, roles, functions and databases. It reads configuration only: never file contents, secret values or database rows.", points: ["Agentless: nothing to install", "Configuration only, never contents"], panel: <InventoryPanel /> },
  { id: "connect", eyebrow: "Connect", title: "Every relationship, mapped.", body: "Security-group rules become lateral movement. IAM policies become permissions. Role trust becomes reachability. The result is one graph of how things can reach each other.", points: ["Network, identity and data in one graph", "Every branch drawn, not just the shortest"], panel: <GraphPanel height={340} /> },
  { id: "prioritize", eyebrow: "Prioritize", title: "The routes that matter, ranked.", body: "Every route from the internet to sensitive data is found, then scored on five explainable factors. The worst route is at the top, with the evidence behind each hop.", points: ["Explainable risk scores", "Critical routes stand out"], panel: <PathsPanel /> },
  { id: "fix", eyebrow: "Fix", title: "Close one door, lose the most routes.", body: "Fix ranking shows which single change removes the most attack paths. Simulate it on a copy first, so you see what changes before you touch anything real.", points: ["Ranked by paths removed", "Simulated on a copy"], panel: <FixPanel /> },
] as const;

const FEATURES = [
  [Cloud, "Live from your AWS account", "Connect with a read-only IAM role and re-sync on demand. Or import an environment file."],
  [GitBranch, "Every branch, ranked", "DFS finds all routes. Dijkstra and Yen's K-shortest rank the most likely ones, so the critical branches stand out."],
  [ShieldAlert, "Explainable risk", "Each score shows its five factors. It is a project model and is never presented as an industry standard."],
  [Layers, "Network aware", "Security group rules become lateral movement. Placement alone never counts as an attacker step."],
  [Target, "ATT&CK on every hop", "A technique is mapped to each step, so the path reads like an incident report."],
  [FlaskConical, "What-if simulation", "Remove a permission or exposure on a copy and see which paths and targets are affected."],
  [Wrench, "Fix ranking", "Single changes ranked by how many attack paths they remove, critical paths first."],
  [Bot, "Contextual Security Advisor", "The built-in advisor explains what the deterministic engine found in plain language."],
] as const;

const SERVICES = ["EC2", "VPC", "Security groups", "IAM roles and users", "S3", "Lambda", "RDS", "Elastic Load Balancing", "API Gateway", "Secrets Manager"];

const FAQ = [
  ["What can the CloudTrace role do?", `Only read configuration: ${AWS_FACTS.actions} Describe, List and Get actions. It cannot create, change, stop or delete anything, and the role carries an explicit deny on reading data, such as S3 objects and secret values.`],
  ["Does CloudTrace see my data?", "No. It reads how things are configured, not what is stored in them. No files, database rows, secret values, parameters or keys are read."],
  ["Does it run exploits or probe my network?", "No. It models reachability from configuration. It never sends traffic to your workloads and never runs an exploit."],
  ["How are credentials handled?", "With the recommended role, none are stored: CloudTrace assumes the role for about an hour at a time, using an external id. If you choose access keys instead, they are stored encrypted and never shown again."],
  ["How do I revoke access?", "Delete the CloudFormation stack. Access ends immediately, and sessions already issued expire within the hour."],
] as const;

export default function Landing() {
  const { theme, reducedMotion } = usePrefs();
  const mobile = useIsMobile();
  useDocumentTitle();

  const scroller = useRef<HTMLDivElement>(null), bar = useRef<HTMLDivElement>(null), story = useRef<HTMLDivElement>(null);
  const world = useRef<WorldState>({ progress: 0, visible: true, px: 0, py: 0 });
  const [step, setStep] = useState(0);
  const [chapter, setChapter] = useState(0);
  const [inStory, setInStory] = useState(true);

  // scroll conductor: native scroll in, one normalised value out (it drives the 3D world and the progress rail)
  useEffect(() => {
    const el = scroller.current, region = story.current;
    if (!el || !region) return;
    let raf = 0;
    // where each stage sits, in scroll coordinates; re-measured whenever the layout changes
    let anchors: number[] = [0], end = 1;
    const measure = () => {
      const top = (id: string) => {
        const n = document.getElementById(id);
        return n ? el.scrollTop + n.getBoundingClientRect().top - el.getBoundingClientRect().top : 0;
      };
      const vh = el.clientHeight, last = document.getElementById(CHAPTERS[CHAPTERS.length - 1].id);
      anchors = CHAPTERS.map((c, k) => (k === 0 ? 0 : Math.max(0, top(c.id) - vh * 0.5))); // a stage begins as its section reaches mid-screen
      end = last ? top(last.id) + last.offsetHeight - vh : region.offsetHeight;
    };
    const update = () => {
      raf = 0;
      const p = progressByAnchors(el.scrollTop, anchors, end);
      world.current.progress = p;
      world.current.visible = el.scrollTop < region.offsetHeight + el.clientHeight * 0.25; // later sections are opaque
      setChapter((c) => (chapterAt(p) === c ? c : chapterAt(p)));
      setInStory((v) => (v === world.current.visible ? v : world.current.visible));
      const total = el.scrollHeight - el.clientHeight;
      if (bar.current) bar.current.style.transform = `scaleX(${total > 0 ? el.scrollTop / total : 0})`;
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(update); };
    el.addEventListener("scroll", onScroll, { passive: true });
    const ro = new ResizeObserver(() => { measure(); onScroll(); });
    ro.observe(region);
    measure();
    update();
    return () => { el.removeEventListener("scroll", onScroll); ro.disconnect(); cancelAnimationFrame(raf); };
  }, []);
  // which story step is in the middle of the screen decides which panel the sticky stage shows
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined" || mobile) return;
    const io = new IntersectionObserver((entries) => entries.forEach((e) => { if (e.isIntersecting) setStep(Number((e.target as HTMLElement).dataset.step)); }), { root: scroller.current, rootMargin: "-42% 0px -48% 0px" });
    document.querySelectorAll("[data-step]").forEach((n) => io.observe(n));
    return () => io.disconnect();
  }, [mobile]);

  // mouse effects (desktop pointers only, never with reduced motion): the camera leans toward the cursor, and the hero has a spotlight
  const onPointer = (e: React.PointerEvent) => {
    if (reducedMotion || e.pointerType !== "mouse") return;
    world.current.px = (e.clientX / window.innerWidth - 0.5) * 2;
    world.current.py = (e.clientY / window.innerHeight - 0.5) * 2;
  };
  const onHeroMove = (e: React.PointerEvent<HTMLElement>) => {
    if (reducedMotion || e.pointerType !== "mouse") return;
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty("--spot-x", `${e.clientX - r.left}px`);
    e.currentTarget.style.setProperty("--spot-y", `${e.clientY - r.top}px`);
  };
  const go = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
  // the light band: white on the dark theme, midnight on the light theme (the 30% of the 60/30/10 balance)
  const inverse = theme === "dark" ? "on-light" : "on-dark";
  const navLink = "relative py-1 text-[14px] font-medium text-fg/80 transition-colors hover:text-heading after:absolute after:inset-x-0 after:-bottom-0.5 after:h-0.5 after:origin-left after:scale-x-0 after:bg-brand after:transition-transform hover:after:scale-x-100";
  const btnPrimary = "inline-flex h-12 items-center gap-2 rounded-full bg-brand px-7 font-semibold text-on-brand transition hover:bg-brand-2 hover:shadow-[0_0_0_6px_color-mix(in_oklab,var(--lime)_25%,transparent)]";
  const btnGhost = "inline-flex h-12 items-center rounded-full border border-fg/25 px-7 font-medium text-heading transition-colors hover:border-brand hover:text-accent";

  return (
    <div ref={scroller} onPointerMove={onPointer} className="landing relative h-full overflow-auto bg-bg">
      {/* the one persistent 3D world, scrolled through; sections after the story are opaque and cover it */}
      <div className="pointer-events-none fixed inset-0 z-0">
        <Suspense fallback={null}>
          <ScrollWorld key={`${theme}-${reducedMotion}`} state={world} reduced={reducedMotion} className="h-full w-full" />
        </Suspense>
      </div>
      <div ref={bar} aria-hidden="true" className="fixed inset-x-0 top-0 z-40 h-0.5 origin-left scale-x-0 bg-brand" />

      <header className="sticky top-0 z-30 border-b border-line/60 bg-bg/80 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-8">
          <Link to="/" className="flex items-center gap-2 text-lg font-semibold tracking-tight text-heading">
            <Waypoints size={20} className="text-accent" aria-hidden="true" />
            CloudTrace
          </Link>
          <nav aria-label="Sections" className="hidden items-center gap-7 md:flex">
            {[["product", "Product"], ["graph", "Live graph"], ["aws", "AWS access"], ["faq", "FAQ"]].map(([id, label]) => (
              <a key={id} href={`#${id}`} onClick={(e) => { e.preventDefault(); go(id); }} className={navLink}>{label}</a>
            ))}
          </nav>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <Link to="/login" className="hidden rounded-full px-4 py-2 text-[14px] font-medium text-heading hover:text-accent sm:inline-block">Sign in</Link>
            <Link to="/register" className="inline-flex h-10 items-center rounded-full bg-brand px-5 text-[14px] font-semibold text-on-brand transition hover:bg-brand-2">Get started</Link>
          </div>
        </div>
      </header>

      {/* progress rail: where you are in the story (names appear on hover) */}
      <nav aria-label="Story" className={`fixed right-5 top-1/2 z-30 hidden -translate-y-1/2 flex-col items-end gap-3 transition-opacity duration-300 lg:flex ${inStory ? "opacity-100" : "pointer-events-none opacity-0"}`}>
        {CHAPTERS.map((c, i) => (
          <a key={c.id} href={`#${c.id}`} onClick={(e) => { e.preventDefault(); go(c.id); }} aria-current={chapter === i ? "step" : undefined} className="group flex items-center gap-3">
            <span className={`text-[11px] font-semibold uppercase tracking-wider opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 ${chapter === i ? "text-heading" : "text-muted"}`}>{c.name}</span>
            <span className={`rail-dot block w-1 rounded-full ${chapter === i ? "h-9 bg-brand" : "h-3 bg-fg/30 group-hover:bg-fg/60"}`} />
          </a>
        ))}
      </nav>

      <div ref={story} className="relative z-10">
      {/* ---------- hero: the real dashboard on a real analysis ---------- */}
      <section id="overview" onPointerMove={onHeroMove} className="relative overflow-hidden">
        <div aria-hidden="true" className="hero-glow pointer-events-none absolute inset-0" />
        <div aria-hidden="true" className="spotlight pointer-events-none absolute inset-0" />
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[linear-gradient(90deg,color-mix(in_oklab,var(--color-bg)_82%,transparent)_0%,color-mix(in_oklab,var(--color-bg)_30%,transparent)_50%,transparent_80%)]" />
        <div className="relative mx-auto grid max-w-7xl items-center gap-12 px-4 pb-20 pt-16 sm:px-8 lg:grid-cols-[1.02fr_0.98fr] lg:pb-28 lg:pt-24">
          <div>
            <p className="eyebrow">AWS attack path analysis</p>
            <h1 className="hero-title mt-5">
              See the route <span className="hl">before</span> they do.
            </h1>
            <p className="mt-6 max-w-xl text-[17px] leading-relaxed text-fg/85">
              CloudTrace reads your AWS account with a read-only role, maps every route from the internet to your sensitive data, and ranks what to fix first. It models reachability. It never runs an exploit.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link to="/register" className={btnPrimary}>Create an account <ArrowRight size={16} aria-hidden="true" /></Link>
              <Link to="/login" className={btnGhost}>Sign in</Link>
            </div>
            <ul className="mt-9 flex flex-wrap gap-x-6 gap-y-2 text-[13px] text-muted">
              {["Read-only IAM role", "12 security rules", "Explicit deny on data access"].map((t) => (
                <li key={t} className="flex items-center gap-2"><span className="h-1.5 w-1.5 rounded-full bg-brand" aria-hidden="true" />{t}</li>
              ))}
            </ul>
          </div>
          <div className="relative">
            <DashboardPreview />
            <p className="mt-3 text-center text-[12px] text-muted">The real dashboard, on the bundled sample AWS environment.</p>
          </div>
        </div>
        <div className="relative mx-auto max-w-7xl px-4 pb-8 sm:px-8" aria-hidden="true">
          <div className="wordmark">
            {"CloudTrace".split("").map((ch, i) => (
              <span key={i} className={`ch ${i >= 5 ? "lime" : ""}`} style={{ "--i": i } as React.CSSProperties}>{ch}</span>
            ))}
          </div>
          <div className="scroll-cue mt-6 text-center text-[11px] font-semibold uppercase tracking-[0.2em] text-muted">Scroll</div>
        </div>
      </section>

      {/* ---------- product story: a sticky stage beside the text ---------- */}
      <section id="product" className="scroll-mt-16">
        <div className="mx-auto max-w-7xl px-4 py-24 sm:px-8">
          <Reveal className="inline-block max-w-3xl rounded-2xl border border-line bg-bg/70 p-7 backdrop-blur-md sm:p-9">
            <p className="eyebrow">How it works</p>
            <h2 className="mt-3 max-w-3xl text-[clamp(2rem,4.2vw,3.2rem)] leading-[1.05] text-heading">From read-only access to a ranked list of fixes.</h2>
          </Reveal>
          <div className="mt-14 grid gap-12 lg:grid-cols-2 lg:gap-16">
            <div>
              {STEPS.map((s, i) => (
                <div key={s.id} id={s.id} data-step={i} className="flex scroll-mt-24 flex-col justify-center py-10 lg:min-h-[64vh]">
                  <div className="max-w-xl rounded-2xl border border-line bg-bg/70 p-7 backdrop-blur-md sm:p-9">
                  <p className="eyebrow">{s.eyebrow}</p>
                  <h3 className="mt-3 text-[clamp(1.6rem,3vw,2.3rem)] leading-[1.08] text-heading">{s.title}</h3>
                  <p className="mt-4 max-w-lg text-[16px] leading-relaxed text-fg/85">{s.body}</p>
                  <ul className="mt-5 space-y-2 text-[14px] text-muted">
                    {s.points.map((p) => <li key={p} className="flex items-center gap-2"><span className="h-1.5 w-1.5 rounded-full bg-brand" aria-hidden="true" />{p}</li>)}
                  </ul>
                  {mobile && <div className="mt-6">{s.panel}</div>}
                  </div>
                </div>
              ))}
            </div>
            {!mobile && (
              <div className="relative hidden lg:block">
                <div className="sticky top-28">
                  <div key={step} className="stage-in">{STEPS[step].panel}</div>
                  <div className="mt-4 flex justify-center gap-1.5" aria-hidden="true">
                    {STEPS.map((s, i) => <span key={s.id} className={`rail-dot h-1.5 rounded-full ${i === step ? "w-8 bg-brand" : "w-1.5 bg-fg/25"}`} />)}
                  </div>
                  <p className="mt-3 text-center text-[12px] text-muted">Real components on the bundled sample AWS environment.</p>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>
      </div>

      <section aria-label="What CloudTrace reads" className={`${inverse} overflow-hidden bg-bg py-12`}>
        <p className="eyebrow mb-6 px-4 text-center sm:px-8">It reads the configuration of</p>
        <Marquee items={SERVICES} />
        <p className="mx-auto mt-8 max-w-3xl px-4 text-center text-[15px] text-fg/80 sm:px-8">
          It never reads what is inside: no files, no database rows, no secret values, no keys. The role carries an explicit deny for those actions.
        </p>
      </section>

      <section id="graph" className="scroll-mt-16 border-b border-line bg-bg py-24">
        <div className="mx-auto max-w-7xl px-4 sm:px-8">
          <Reveal>
            <p className="eyebrow">Live graph</p>
            <h2 className="mt-3 max-w-2xl text-[clamp(2rem,4vw,3rem)] leading-[1.05] text-heading">See every route in one graph.</h2>
            <p className="mt-4 max-w-2xl text-muted">
              This is the real graph component on the sample environment: {STATS.resources} resources, {STATS.paths} attack paths, two entry points. Every branch is drawn. Line style shows the kind of link, ring colour shows risk, and critical branches are heavier. Hover or tap anything for details.
            </p>
          </Reveal>
          <div className="mt-8"><GraphPanel height={520} title="Attack graph · sample AWS environment" /></div>
        </div>
      </section>

      {/* ---------- AWS access: how the connection works ---------- */}
      <section id="aws" className={`${inverse} scroll-mt-16 bg-bg py-24`}>
        <div className="mx-auto max-w-7xl px-4 sm:px-8">
          <Reveal>
            <p className="eyebrow">AWS access</p>
            <h2 className="mt-3 max-w-4xl text-[clamp(2rem,4.2vw,3.2rem)] leading-[1.05] text-heading">One read-only role. Nothing else.</h2>
            <p className="mt-4 max-w-2xl text-muted">You deploy one CloudFormation stack. CloudTrace shows the exact steps and file, tests the connection without saving anything, and lists any missing permission before you commit.</p>
          </Reveal>
          <div className="mt-12 grid items-stretch gap-6 lg:grid-cols-[1.15fr_0.85fr]">
            <Reveal className="rounded-2xl border border-line bg-panel p-6 shadow-[var(--card-shadow)] sm:p-8">
              <div className="grid items-center gap-3 md:grid-cols-[1fr_auto_1fr_auto_1fr]">
                {[{ t: "CloudTrace", d: "Runs the analysis" }, { l: "sts:AssumeRole + external id" }, { t: "CloudTraceReadOnly", d: "A role in your AWS account", hot: true }, { l: "Describe · List · Get" }, { t: "Your resources", d: "EC2, S3, IAM, Lambda, RDS" }].map((b, i) =>
                  "l" in b ? (
                    <div key={i} className="flex flex-col items-center text-center md:w-28">
                      <span className="text-[11px] font-medium leading-tight text-muted">{b.l}</span>
                      <ArrowRight size={18} className="mt-1 rotate-90 text-accent md:rotate-0" aria-hidden="true" />
                    </div>
                  ) : (
                    <div key={i} className={`rounded-xl border px-4 py-4 ${"hot" in b && b.hot ? "border-brand bg-brand/10" : "border-line bg-raised"}`}>
                      <div className="text-[14px] font-semibold text-heading">{b.t}</div>
                      <div className="mt-0.5 text-[12px] leading-snug text-muted">{b.d}</div>
                    </div>
                  ),
                )}
              </div>
              <dl className="mt-8 grid gap-6 sm:grid-cols-3">
                <div><dt className="text-[12px] font-medium text-muted">Read-only actions</dt><dd className="mt-1 text-4xl font-semibold tracking-tight text-heading"><CountUp to={AWS_FACTS.actions} /></dd></div>
                <div><dt className="text-[12px] font-medium text-muted">Writes allowed</dt><dd className="mt-1 text-4xl font-semibold tracking-tight text-heading">0</dd></div>
                <div><dt className="text-[12px] font-medium text-muted">Standing keys stored</dt><dd className="mt-1 text-4xl font-semibold tracking-tight text-heading">0</dd></div>
              </dl>
            </Reveal>
            <Reveal delay={90} className="flex flex-col rounded-2xl border border-line bg-panel p-6 shadow-[var(--card-shadow)] sm:p-8">
              <h3 className="text-lg text-heading">Deploy the role</h3>
              <ol className="mt-4 space-y-3 text-[14px] text-fg/85">
                <li className="flex gap-3"><span className="mt-0.5 h-1.5 w-1.5 shrink-0 translate-y-1.5 rounded-full bg-brand" aria-hidden="true" />Create the stack from the template CloudTrace gives you.</li>
                <li className="flex gap-3"><span className="mt-0.5 h-1.5 w-1.5 shrink-0 translate-y-1.5 rounded-full bg-brand" aria-hidden="true" />Paste the role ARN and choose your regions.</li>
                <li className="flex gap-3"><span className="mt-0.5 h-1.5 w-1.5 shrink-0 translate-y-1.5 rounded-full bg-brand" aria-hidden="true" />Test, then sync. Revoke any time by deleting the stack.</li>
              </ol>
              <pre className="mt-auto whitespace-pre-wrap rounded-lg border border-line bg-raised p-3 pt-3 font-mono text-[11.5px] leading-relaxed text-fg [overflow-wrap:anywhere]">{"aws cloudformation deploy \\\n  --template-file cloudtrace-readonly.yaml \\\n  --stack-name cloudtrace-readonly \\\n  --capabilities CAPABILITY_NAMED_IAM"}</pre>
            </Reveal>
          </div>
        </div>
      </section>

      <section id="features" className="scroll-mt-16 mx-auto max-w-7xl px-4 py-24 sm:px-8">
        <Reveal>
          <p className="eyebrow">Capabilities</p>
          <h2 className="mt-3 max-w-2xl text-[clamp(2rem,4vw,3rem)] leading-[1.05] text-heading">Everything to investigate and fix.</h2>
        </Reveal>
        <div className="mt-10 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {FEATURES.map(([Icon, t, d], i) => (
            <Reveal key={t} delay={(i % 4) * 70} className="sweep group rounded-2xl border border-line bg-panel p-6 shadow-[var(--card-shadow)] transition hover:border-brand">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand/15 text-accent transition-colors group-hover:bg-brand group-hover:text-on-brand">
                <Icon size={21} aria-hidden="true" />
              </span>
              <h3 className="mt-4 text-[17px] text-heading">{t}</h3>
              <p className="mt-2 text-[14.5px] leading-relaxed text-muted">{d}</p>
            </Reveal>
          ))}
        </div>
      </section>

      <section id="faq" className="scroll-mt-16 border-t border-line bg-panel py-24">
        <div className="mx-auto grid max-w-7xl gap-10 px-4 sm:px-8 lg:grid-cols-[0.8fr_1.2fr]">
          <Reveal>
            <p className="eyebrow">Security and access</p>
            <h2 className="mt-3 text-[clamp(2rem,4vw,3rem)] leading-[1.05] text-heading">Questions you should ask.</h2>
          </Reveal>
          <div className="divide-y divide-line rounded-2xl border border-line bg-bg">
            {FAQ.map(([q, a]) => (
              <details key={q} className="group px-5 py-4">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-semibold text-heading">
                  {q}
                  <ChevronDown size={18} className="shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden="true" />
                </summary>
                <p className="mt-3 text-[14.5px] leading-relaxed text-muted">{a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section className="relative overflow-hidden border-t border-line bg-bg px-4 py-28 text-center sm:px-8">
        <div aria-hidden="true" className="hero-glow pointer-events-none absolute inset-0" />
        <Reveal className="relative">
          <h2 className="mx-auto max-w-4xl text-[clamp(2.3rem,6vw,4.8rem)] leading-[1.02] text-heading">
            Trace the route <span className="text-accent">before</span> an attacker does.
          </h2>
          <p className="mx-auto mt-6 max-w-xl text-muted">Start from a bundled sample in a minute, or connect a read-only role in your AWS account.</p>
          <div className="mt-9 flex flex-wrap justify-center gap-3">
            <Link to="/register" className={btnPrimary}>Create an account <ArrowRight size={16} aria-hidden="true" /></Link>
            <Link to="/login" className={btnGhost}>Sign in</Link>
          </div>
        </Reveal>
      </section>

      <footer className="border-t border-line bg-bg px-4 py-8 text-center sm:px-8">
        <p className="text-[13px] text-muted">CloudTrace · AWS attack path analysis · models reachability, runs no exploits</p>
      </footer>
    </div>
  );
}
