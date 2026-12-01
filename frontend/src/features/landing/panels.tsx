import { useMemo } from "react";
import { Background, ReactFlow } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { ArrowRight, Globe } from "lucide-react";
import { usePrefs } from "../../lib/prefs";
import { NETWORK_SUBTYPES, serviceLabel } from "../../lib/aws";
import { SEV_ORDER, type AttackPath, type GraphData, type ResourceRow, type Severity } from "../../lib/types";
import { SeverityBadge } from "../../components/ui";
import { AllocationBar, ProgressBar, toneVar, type Tone } from "../../components/dashboard";
import { buildFlow, edgeTypes, nodeTypes } from "../attack-paths/graphKit";
import { useGraphHover } from "../attack-paths/GraphHover";
import sample from "./sample.json";

/**
 * Everything the landing page shows is the real product on a real analysis result: the bundled sample AWS environment
 * (resources, ranked attack paths and choke points exactly as the engine produced them). Nothing here is invented.
 */
export const PATHS = sample.paths as unknown as AttackPath[];
export const ROWS = sample.resources as unknown as ResourceRow[];
export const GRAPH = sample.graph as unknown as GraphData;
export const CHOKE = new Map(sample.chokePoints.map((c) => [c.id, c.paths]));
const NAME = new Map(ROWS.map((r) => [r.id, r.name]));
const nm = (id: string) => (id === "internet" ? "Internet" : NAME.get(id) ?? id);

const SEVS: Severity[] = ["critical", "high", "medium", "low", "info"];
const TONE: Record<Severity, Tone> = { critical: "crit", high: "high", medium: "med", low: "low", info: "info" };
export const STATS = (() => {
  const body = ROWS.filter((r) => !NETWORK_SUBTYPES.includes(r.subtype));
  return {
    resources: ROWS.length,
    paths: PATHS.length,
    critical: PATHS.filter((p) => p.risk.severity === "critical").length,
    exposed: body.filter((r) => r.public).length,
    bySeverity: SEVS.map((k) => ({ name: k[0].toUpperCase() + k.slice(1), tone: TONE[k], value: PATHS.filter((p) => p.risk.severity === k).length })),
  };
})();
const ranked = [...PATHS].sort((a, b) => b.risk.score - a.risk.score);

/** The frame around real UI. */
export function Window({ title, children, className = "" }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={`window ${className}`}>
      <div className="window-bar" aria-hidden="true"><i /><i /><i /><span className="ml-3 truncate text-[11px] font-medium text-muted">{title}</span></div>
      {children}
    </div>
  );
}

const Tile = ({ label, value, tone }: { label: string; value: number; tone?: Tone }) => (
  <div className="rounded-lg border border-line bg-bg/50 px-3 py-2.5">
    <div className="text-[11px] font-medium text-muted">{label}</div>
    <div className="mt-0.5 text-2xl font-semibold tabular-nums tracking-tight" style={tone ? { color: toneVar[tone] } : undefined}>{value}</div>
  </div>
);

/** The ranked routes: severity, the route itself, and its risk score. */
function PathList({ n }: { n: number }) {
  return (
    <ul className="divide-y divide-line">
      {ranked.slice(0, n).map((p) => (
        <li key={p.id} className="flex items-center gap-3 px-4 py-2.5">
          <SeverityBadge s={p.risk.severity} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1 truncate text-[12.5px] font-medium text-heading">
              {[p.nodes[0], p.nodes[p.nodes.length - 1]].map((id, i) => (
                <span key={id} className="flex items-center gap-1 truncate">
                  {i === 1 && <ArrowRight size={12} className="shrink-0 text-muted" aria-hidden="true" />}
                  {i === 0 && id === "internet" && <Globe size={12} className="shrink-0 text-accent" aria-hidden="true" />}
                  <span className="truncate">{nm(id)}</span>
                </span>
              ))}
            </div>
            <div className="truncate text-[11px] text-muted">{p.nodes.length - 1} hops · {p.nodes.slice(1, -1).map(nm).join(" → ") || "direct"}</div>
          </div>
          <div className="w-14 shrink-0 text-right text-[11px] tabular-nums text-muted">
            <div className="font-semibold text-heading">{p.risk.score}</div>
            <ProgressBar pct={p.risk.score} tone={TONE[p.risk.severity]} label={`Risk score ${p.risk.score}`} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** The hero: the dashboard's real components on the sample result. */
export function DashboardPreview() {
  return (
    <Window title="CloudTrace · Home · sample AWS environment">
      <div className="space-y-3 p-4">
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <Tile label="Critical paths" value={STATS.critical} tone="crit" />
          <Tile label="Attack paths" value={STATS.paths} />
          <Tile label="Resources" value={STATS.resources} />
          <Tile label="Internet-facing" value={STATS.exposed} tone="high" />
        </div>
        <div className="rounded-lg border border-line bg-bg/50 p-3">
          <div className="mb-2 flex items-center justify-between text-[11px] font-medium text-muted"><span>Attack paths by severity</span><span>{STATS.paths} total</span></div>
          <AllocationBar parts={STATS.bySeverity} label="Attack paths by severity" />
        </div>
      </div>
      <div className="border-t border-line">
        <div className="px-4 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wider text-muted">Top attack paths</div>
        <PathList n={3} />
      </div>
    </Window>
  );
}

export function InventoryPanel() {
  const by = useMemo(() => {
    const m = new Map<string, { n: number; exposed: number }>();
    for (const r of ROWS) { const e = m.get(r.subtype) ?? { n: 0, exposed: 0 }; e.n++; if (r.public) e.exposed++; m.set(r.subtype, e); }
    return [...m.entries()].sort((a, b) => b[1].n - a[1].n);
  }, []);
  const max = Math.max(...by.map(([, v]) => v.n));
  return (
    <Window title="Inventory · everything the read-only role can see">
      <ul className="space-y-2.5 p-4">
        {by.slice(0, 8).map(([k, v]) => (
          <li key={k} className="flex items-center gap-3 text-[12.5px]">
            <span className="w-36 shrink-0 truncate text-heading">{serviceLabel(k)}</span>
            <span className="h-2 flex-1 overflow-hidden rounded-full bg-raised"><span className="block h-full rounded-full bg-brand" style={{ width: `${(v.n / max) * 100}%` }} /></span>
            <span className="w-6 text-right tabular-nums text-muted">{v.n}</span>
            {v.exposed > 0 ? <span className="w-20 text-right text-[11px] font-medium text-high">{v.exposed} exposed</span> : <span className="w-20" />}
          </li>
        ))}
      </ul>
      <div className="border-t border-line px-4 py-2.5 text-[11px] text-muted">{ROWS.length} resources · configuration only, never contents</div>
    </Window>
  );
}

export function GraphPanel({ height = 360, title = "Attack graph · sample AWS environment" }: { height?: number; title?: string }) {
  const { theme } = usePrefs();
  const hover = useGraphHover({ g: GRAPH, resources: ROWS, paths: PATHS, choke: CHOKE });
  const flow = useMemo(() => buildFlow({ g: GRAPH, resources: ROWS, all: PATHS, filtered: PATHS, selected: null, hood: null, scope: "", choke: CHOKE, dir: "LR", showAll: true, mode: "all" }), []);
  return (
    <Window title={title}>
      <div style={{ height }} className="bg-bg">
        {hover.tip}
        <ReactFlow {...hover.bind} className={`ct-static ${hover.bind.className ?? ""}`} nodes={flow.nodes} edges={flow.edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} colorMode={theme} minZoom={0.1} fitView fitViewOptions={{ padding: 0.12, minZoom: 0.1 }} onInit={(rf) => { setTimeout(() => rf.fitView({ padding: 0.12, minZoom: 0.1 }), 80); }} nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} zoomOnScroll={false} zoomOnPinch={false} zoomOnDoubleClick={false} panOnDrag={false} preventScrolling={false} proOptions={{ hideAttribution: true }}>
          <Background color="var(--graph-dots)" gap={26} />
        </ReactFlow>
      </div>
    </Window>
  );
}

export function PathsPanel() {
  return (
    <Window title="Attack paths · ranked by risk">
      <PathList n={5} />
      <div className="border-t border-line px-4 py-2.5 text-[11px] text-muted">Each score shows its five factors. A project model, not an industry standard.</div>
    </Window>
  );
}

export function FixPanel() {
  const top = sample.chokePoints.slice(0, 3);
  return (
    <Window title="Fix ranking · what closing one thing removes">
      <ul className="space-y-4 p-4">
        {top.map((c, i) => (
          <li key={c.id}>
            <div className="flex items-baseline justify-between gap-3 text-[13px]">
              <span className="font-semibold text-heading">{i === 0 ? "Close " : ""}{nm(c.id)}</span>
              <span className="tabular-nums text-muted">removes {c.paths} of {STATS.paths} paths</span>
            </div>
            <div className="mt-1.5"><ProgressBar pct={c.share * 100} tone={i === 0 ? "ok" : "accent"} label={`${nm(c.id)} sits on ${Math.round(c.share * 100)}% of attack paths`} /></div>
          </li>
        ))}
      </ul>
      <div className="border-t border-line px-4 py-2.5 text-[11px] text-muted">Simulated on a copy. Nothing in your account is changed.</div>
    </Window>
  );
}

export const maxSeverity = (ps: AttackPath[]) => ps.reduce<Severity>((m, p) => (SEV_ORDER[p.risk.severity] > SEV_ORDER[m] ? p.risk.severity : m), "info");
