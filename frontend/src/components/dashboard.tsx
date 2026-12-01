import type { LucideIcon } from "lucide-react";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import type { ReactNode } from "react";
import { ago } from "../lib/format";
import { serviceLabel } from "../lib/aws";
import { gradeOf, gradeText } from "../lib/posture";
import { Area, AreaChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

/** Colour tokens usable in both CSS and SVG. They follow the active theme. */
export type Tone = "accent" | "crit" | "high" | "med" | "low" | "ok" | "info" | "muted";
export const toneVar: Record<Tone, string> = {
  accent: "var(--color-accent)",
  crit: "var(--color-crit)",
  high: "var(--color-high)",
  med: "var(--color-med)",
  low: "var(--color-low)",
  ok: "var(--color-ok)",
  info: "var(--color-info)",
  muted: "var(--color-muted)",
};
const tint = (t: Tone, pct = 16) => `color-mix(in oklab, ${toneVar[t]} ${pct}%, transparent)`;

export function DashboardCard({ className = "", children }: { className?: string; children: ReactNode }) {
  return (
    <section className={`rounded-2xl border border-line bg-panel shadow-[var(--card-shadow)] ${className}`}>{children}</section>
  );
}

export function IconBadge({ icon: Icon, tone = "accent" }: { icon: LucideIcon; tone?: Tone }) {
  return (
    <span
      aria-hidden="true"
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border"
      style={{ background: tint(tone), color: toneVar[tone], borderColor: tint(tone, 28) }}
    >
      <Icon size={16} />
    </span>
  );
}

/** Title row of a card: label on the left, icon badge (or an action) on the right. */
export function DetailHeader({ title, icon, tone, action }: { title: string; icon?: LucideIcon; tone?: Tone; action?: ReactNode }) {
  return (
    <header className="flex items-center justify-between gap-3">
      <h2 className="text-[13px] font-semibold tracking-tight text-muted">{title}</h2>
      {action ?? (icon ? <IconBadge icon={icon} tone={tone} /> : null)}
    </header>
  );
}

/** Small pill showing a change. `good` decides the colour, not the direction, because fewer attack paths is good news. */
export function DetailTag({ delta, good, suffix = "", label }: { delta: number | null; good: "down" | "up" | "none"; suffix?: string; label?: string }) {
  if (delta === null) return <span className="text-xs text-muted">{label ?? "First scan"}</span>;
  const tone: Tone = delta === 0 || good === "none" ? "muted" : (delta < 0) === (good === "down") ? "ok" : "crit";
  const Icon = delta === 0 ? Minus : delta > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium tabular-nums"
      style={{ background: tint(tone, 14), color: toneVar[tone] }}
      aria-label={`${delta > 0 ? "up" : delta < 0 ? "down" : "no change"} ${Math.abs(delta)}${suffix} since the previous scan`}
    >
      <Icon size={12} aria-hidden="true" />
      {delta > 0 ? "+" : ""}
      {delta}
      {suffix}
    </span>
  );
}

export function ChartMarker({ tone, label }: { tone: Tone; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted">
      <span className="h-2 w-2 rounded-full" style={{ background: toneVar[tone] }} />
      {label}
    </span>
  );
}

/** Tiny trend line for a card. Needs two or more points to say anything, otherwise shows a quiet baseline. */
export function Sparkline({ values, tone = "accent", label }: { values: number[]; tone?: Tone; label: string }) {
  const W = 120, H = 32, pad = 3;
  if (values.length < 2)
    return (
      <svg viewBox={`0 0 ${W} ${H}`} className="h-8 w-full" role="img" aria-label={`${label}: one scan so far`}>
        <line x1={pad} x2={W - pad} y1={H / 2} y2={H / 2} stroke="var(--color-line)" strokeDasharray="3 4" strokeWidth="1.5" />
        <circle cx={W - pad} cy={H / 2} r="2.5" fill={toneVar[tone]} />
      </svg>
    );
  const lo = Math.min(...values), hi = Math.max(...values), span = hi - lo || 1;
  const pts = values.map((v, i) => [pad + (i / (values.length - 1)) * (W - pad * 2), H - pad - ((v - lo) / span) * (H - pad * 2)]);
  const d = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-8 w-full" role="img" aria-label={`${label}: ${values.join(", ")}`} preserveAspectRatio="none">
      <path d={`${d} L${pts[pts.length - 1][0]} ${H} L${pts[0][0]} ${H} Z`} fill={tint(tone, 14)} />
      <path d={d} fill="none" stroke={toneVar[tone]} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** One horizontal bar split into labelled segments (an allocation). */
export function AllocationBar({ parts, label }: { parts: { value: number; tone: Tone; name: string }[]; label: string }) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  if (!total) return <div className="h-2 rounded-full bg-raised" role="img" aria-label={`${label}: none`} />;
  return (
    <div className="flex h-2 gap-0.5 overflow-hidden rounded-full" role="img" aria-label={`${label}: ${parts.filter((p) => p.value).map((p) => `${p.value} ${p.name}`).join(", ")}`}>
      {parts.filter((p) => p.value).map((p) => (
        <span key={p.name} style={{ width: `${(p.value / total) * 100}%`, background: toneVar[p.tone] }} className="min-w-1 first:rounded-l-full last:rounded-r-full" />
      ))}
    </div>
  );
}

export function ProgressBar({ pct, tone = "ok", label }: { pct: number; tone?: Tone; label: string }) {
  const v = Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : 0; // the value reported to assistive technology must stay inside 0-100
  return (
    <div className="h-2 overflow-hidden rounded-full bg-raised" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v)}>
      <div className="h-full rounded-full transition-all" style={{ width: `${v}%`, background: toneVar[tone] }} />
    </div>
  );
}

/** A labelled number tile under the large chart. */
export function MetricTile({ label, value, tone, hint }: { label: string; value: ReactNode; tone?: Tone; hint?: string }) {
  return (
    <div className="rounded-md border border-line bg-bg/40 px-3 py-2.5">
      <div className="text-xs text-muted">{label}</div>
      <div className="dashboard-metric mt-0.5 text-xl font-semibold" style={tone ? { color: toneVar[tone] } : undefined}>{value}</div>
      {hint && <div className="text-[11px] text-muted">{hint}</div>}
    </div>
  );
}

export interface TrendPoint { label: string; paths: number; critical: number; findings: number }
function TrendTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border border-line bg-panel px-3 py-2 text-xs shadow-lg">
      <div className="mb-1 font-medium text-heading">{label}</div>
      {payload.map((p: any) => (
        <div key={p.dataKey} className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-muted"><span className="h-2 w-2 rounded-full" style={{ background: p.color }} />{p.name}</span>
          <span className="tabular-nums text-fg">{p.value}</span>
        </div>
      ))}
    </div>
  );
}
/** Area chart of how risk moved scan by scan, drawn on the dot-grid surface. */
export function TrendChart({ data }: { data: TrendPoint[] }) {
  const summary = data.map((d) => `${d.label}: ${d.paths} paths, ${d.critical} critical, ${d.findings} findings`).join("; ");
  return (
    <div className="dashboard-dot-grid h-60 rounded-md border border-line bg-bg/30 p-2" role="img" aria-label={`Risk over time. ${summary}`}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 10, right: 12, bottom: 0, left: -18 }}>
          <defs>
            {([["paths", "accent"], ["critical", "crit"], ["findings", "low"]] as const).map(([k, t]) => (
              <linearGradient key={k} id={`trend-${k}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={toneVar[t]} stopOpacity={0.35} />
                <stop offset="100%" stopColor={toneVar[t]} stopOpacity={0} />
              </linearGradient>
            ))}
          </defs>
          <CartesianGrid vertical={false} stroke="var(--color-line)" strokeDasharray="3 5" />
          <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: "var(--color-muted)", fontSize: 11 }} />
          <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fill: "var(--color-muted)", fontSize: 11 }} />
          <Tooltip content={<TrendTooltip />} cursor={{ stroke: "var(--color-line)" }} />
          <Area type="monotone" dataKey="findings" name="Findings" stroke={toneVar.low} strokeWidth={1.8} fill="url(#trend-findings)" />
          <Area type="monotone" dataKey="paths" name="Attack paths" stroke={toneVar.accent} strokeWidth={2} fill="url(#trend-paths)" />
          <Area type="monotone" dataKey="critical" name="Critical paths" stroke={toneVar.crit} strokeWidth={2} fill="url(#trend-critical)" />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Donut with the total in the middle. */
export function Donut({ parts, total, caption }: { parts: { name: string; value: number; color: string }[]; total: number; caption: string }) {
  return (
    <div className="relative mx-auto h-44 w-44" role="img" aria-label={`${total} ${caption}: ${parts.map((p) => `${p.value} ${p.name}`).join(", ")}`}>
      <ResponsiveContainer>
        <PieChart>
          <Pie data={parts} dataKey="value" innerRadius={58} outerRadius={80} paddingAngle={2} stroke="none">
            {parts.map((p) => <Cell key={p.name} fill={p.color} />)}
          </Pie>
        </PieChart>
      </ResponsiveContainer>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        <div className="dashboard-metric text-3xl font-semibold text-heading">{total}</div>
        <div className="text-xs text-muted">{caption}</div>
      </div>
    </div>
  );
}


/** Ring gauge for the posture score. The number and grade are also real text, so the ring is decorative. */
export function PostureGauge({ score }: { score: number }) {
  const grade = gradeOf(score), R = 54, C = 2 * Math.PI * R;
  const tone: Tone = score >= 80 ? "ok" : score >= 55 ? "high" : "crit";
  return (
    <div className="flex items-center gap-5" role="img" aria-label={`Posture score ${score} out of 100, grade ${grade}: ${gradeText[grade]}`}>
      <div className="relative h-32 w-32 shrink-0">
        <svg viewBox="0 0 128 128" className="h-full w-full -rotate-90" aria-hidden="true">
          <circle cx="64" cy="64" r={R} fill="none" stroke="var(--color-line)" strokeWidth="10" />
          <circle cx="64" cy="64" r={R} fill="none" stroke={toneVar[tone]} strokeWidth="10" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - score / 100)} style={{ transition: "stroke-dashoffset 0.8s ease" }} />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="dashboard-metric text-3xl font-semibold text-heading">{score}</span>
          <span className="text-[11px] text-muted">of 100</span>
        </div>
      </div>
      <div className="min-w-0">
        <div className="text-2xl font-semibold" style={{ color: toneVar[tone] }}>Grade {grade}</div>
        <div className="text-sm text-fg">{gradeText[grade]}</div>
        <p className="mt-2 text-xs text-muted">Starts at 100 and drops with each attack path, most for critical ones. A project model, not an industry standard.</p>
      </div>
    </div>
  );
}

/** AWS services in the environment, with how many of each are reachable from the internet. */
export function ServiceBreakdown({ rows }: { rows: { subtype: string; public: boolean }[] }) {
  const by = new Map<string, { n: number; exposed: number }>();
  for (const r of rows) { const e = by.get(r.subtype) ?? { n: 0, exposed: 0 }; e.n++; if (r.public) e.exposed++; by.set(r.subtype, e); }
  const list = [...by.entries()].sort((a, b) => b[1].exposed - a[1].exposed || b[1].n - a[1].n).slice(0, 6);
  const max = Math.max(1, ...list.map(([, v]) => v.n));
  if (!list.length) return <p className="mt-4 text-sm text-muted">No resources yet.</p>;
  return (
    <ul className="mt-4 space-y-3">
      {list.map(([k, v]) => (
        <li key={k}>
          <div className="flex items-baseline justify-between gap-2 text-[13px]">
            <span className="font-medium text-heading">{serviceLabel(k)}</span>
            <span className="tabular-nums text-muted">{v.n}{v.exposed > 0 && <span className="ml-2 font-medium text-high">{v.exposed} exposed</span>}</span>
          </div>
          <div className="mt-1 flex h-1.5 gap-0.5 overflow-hidden rounded-full bg-raised" role="img" aria-label={`${v.n} ${serviceLabel(k)}, ${v.exposed} exposed`}>
            <span className="h-full rounded-full bg-brand" style={{ width: `${((v.n - v.exposed) / max) * 100}%` }} />
            <span className="h-full rounded-full bg-high" style={{ width: `${(v.exposed / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

const ACTIVITY: Record<string, string> = {
  "scan.run": "Scan run",
  "environment.import": "Environment imported",
  "connection.create": "AWS account connected",
  "connection.sync": "AWS account synced",
  "connection.sync_failed": "AWS sync failed",
  "connection.delete": "AWS connection removed",
  "finding.state": "Finding status changed",
};
/** Newest-first list of what happened in the project. */
export function ActivityTimeline({ items }: { items: { id: string; action: string; createdAt: string; user: { name: string } }[] }) {
  if (!items.length) return <p className="mt-4 text-sm text-muted">Nothing has happened in this project yet.</p>;
  return (
    <ol className="mt-4 space-y-0">
      {items.slice(0, 6).map((it, i) => (
        <li key={it.id} className="relative flex gap-3 pb-4 last:pb-0">
          {i < Math.min(items.length, 6) - 1 && <span aria-hidden="true" className="absolute left-[5px] top-3 h-full w-px bg-line" />}
          <span aria-hidden="true" className={`relative mt-1.5 h-[11px] w-[11px] shrink-0 rounded-full border-2 border-panel ${it.action.endsWith("failed") ? "bg-crit" : i === 0 ? "bg-brand" : "bg-line"}`} />
          <div className="min-w-0">
            <div className="text-[13px] font-medium text-heading">{ACTIVITY[it.action] ?? it.action.replace(/[._]/g, " ")}</div>
            <div className="text-xs text-muted">{it.user.name} · {ago(it.createdAt)}</div>
          </div>
        </li>
      ))}
    </ol>
  );
}
