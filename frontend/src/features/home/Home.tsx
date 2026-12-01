import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Background, ReactFlow } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  ArrowRight, Check, Cloud, Globe, Lightbulb, ListChecks, Play, Plus, RefreshCw, Route as RouteIcon, ShieldAlert, Sparkles, TriangleAlert,
} from "lucide-react";
import { errorInfo } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { ago } from "../../lib/format";
import { usePrefs } from "../../lib/prefs";
import { storage } from "../../lib/storage";
import { useDocumentTitle } from "../../lib/useDocumentTitle";
import { useAuditLogs, useConnections, useFindingStates, useProjects, useResult, useRunScan, useScans, useSyncConnection } from "../../lib/queries";
import { SEV_ORDER, type AttackPath, type ChokePoint, type Finding, type GraphData, type ResourceRow, type Severity, type Summary } from "../../lib/types";
import { Button, DataTable, EmptyState, ErrorState, Loading, SEV, SeverityBadge, Tabs } from "../../components/ui";
import {
  ActivityTimeline, AllocationBar, ChartMarker, DashboardCard, Donut, DetailHeader, DetailTag, IconBadge, MetricTile, PostureGauge, ProgressBar, ServiceBreakdown, Sparkline, TrendChart, toneVar,
  type Tone, type TrendPoint,
} from "../../components/dashboard";
import { useGraphHover } from "../attack-paths/GraphHover";
import { buildFlow, edgeTypes, nodeTypes, visibleGraph } from "../attack-paths/graphKit";
import { PROVIDER_LABEL } from "../connections/meta";
import { postureScore } from "../../lib/posture";
import type { LucideIcon } from "lucide-react";

const EMPTY_GRAPH: GraphData = { nodes: [], edges: [] };
const EMPTY_ROWS: ResourceRow[] = [];
const NET = ["vpc", "subnet", "security_group"];
const SEVS: Severity[] = ["critical", "high", "medium", "low", "info"];
const SEV_TONE: Record<Severity, Tone> = { critical: "crit", high: "high", medium: "med", low: "low", info: "info" };

interface Insight { icon: LucideIcon; tone: Tone; title: string; body: string; cta: string; go: () => void; busy?: boolean }

export default function Home() {
  const { theme } = usePrefs();
  useDocumentTitle("Home");
  const { user } = useAuth(), nav = useNavigate(), projects = useProjects();
  const list = projects.data ?? [], stored = storage.get("ct_project");
  const scanned = list.filter((p) => p.summary).sort((a, b) => (b.lastScanAt ?? "").localeCompare(a.lastScanAt ?? ""));
  const active = list.find((p) => p.id === stored && p.summary) ?? scanned[0] ?? list.find((p) => p.id === stored) ?? list[0],
    id = active?.id ?? "";
  const scans = useScans(id),
    paths = useResult<AttackPath[]>(id, "attack-paths"),
    findings = useResult<Finding[]>(id, "findings"),
    resources = useResult<ResourceRow[]>(id, "resources"),
    graph = useResult<GraphData>(id, "graph"),
    choke = useResult<ChokePoint[]>(id, "choke-points"),
    states = useFindingStates(id),
    scan = useRunScan(id),
    conns = useConnections(id),
    audit = useAuditLogs(id),
    sync = useSyncConnection(id);
  const [tab, setTab] = useState<"trend" | "graph" | null>(null);

  const flowData = (() => {
    const g = graph.data?.data, P = paths.data?.data ?? [];
    if (!g || !P.length) return null;
    const top = [...P].sort((a, b) => b.risk.score - a.risk.score).slice(0, 4);
    return buildFlow({ g: visibleGraph(g), resources: resources.data?.data ?? [], all: top, filtered: top, selected: null, hood: null, scope: "", choke: new Map(), dir: "LR", showAll: false, mode: "all", keep: new Set(top.flatMap((p) => p.nodes)) });
  })();
  const hover = useGraphHover({ g: graph.data?.data ?? EMPTY_GRAPH, resources: resources.data?.data ?? EMPTY_ROWS, paths: paths.data?.data });

  if (projects.isLoading) return <Loading />;
  if (projects.error) return <ErrorState message={errorInfo(projects.error).message} onRetry={() => projects.refetch()} />;

  const S = active?.summary ?? null, P = paths.data?.data ?? [], F = findings.data?.data ?? [], R = resources.data?.data ?? [];
  const first = user?.name.split(" ")[0] ?? "";
  const conn = conns.data?.[0];
  const hist = (scans.data ?? []).filter((s) => s.summary);
  const last = hist[hist.length - 1]?.summary, prev = hist[hist.length - 2]?.summary;
  const delta = (k: keyof Summary) => (hist.length >= 2 && last && prev ? last[k] - prev[k] : null);

  const stateMap = new Map((states.data ?? []).map((x) => [`${x.ruleId}|${x.resourceId}`, x.status]));
  const statusOf = (f: Finding) => stateMap.get(`${f.ruleId}|${f.resourceId}`) ?? "open";
  const openN = F.filter((f) => statusOf(f) === "open" || statusOf(f) === "acknowledged").length;
  const highN = F.filter((f) => f.severity === "critical" || f.severity === "high").length;
  const resolvedPct = F.length ? ((F.length - openN) / F.length) * 100 : 0;
  const body = R.filter((r) => !NET.includes(r.subtype));
  const publicRes = body.filter((r) => r.public);
  const pathsBySev = SEVS.map((k) => ({ name: SEV[k].label, tone: SEV_TONE[k], value: P.filter((p) => p.risk.severity === k).length }));
  const dist = SEVS.map((k) => ({ k, name: SEV[k].label, value: F.filter((f) => f.severity === k).length, color: SEV[k].hex })).filter((d) => d.value > 0);

  const byId = new Map(R.map((r) => [r.id, r.name]));
  const nm = (rid: string) => byId.get(rid) ?? (rid === "internet" ? "Internet" : rid);
  const maxSev = new Map<string, Severity>();
  for (const p of P) for (const n of p.nodes.slice(1)) if (!maxSev.has(n) || SEV_ORDER[p.risk.severity] > SEV_ORDER[maxSev.get(n)!]) maxSev.set(n, p.risk.severity);
  const risky = body.map((r) => ({ r, sev: maxSev.get(r.id) }))
    .sort((a, b) => (b.sev ? SEV_ORDER[b.sev] : -1) - (a.sev ? SEV_ORDER[a.sev] : -1) || b.r.pathCount - a.r.pathCount).slice(0, 6);

  // The trend needs distinguishable x labels even when several scans happen on one day.
  const days = hist.map((s) => (s.completedAt ? new Date(s.completedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : ""));
  const trend: TrendPoint[] = hist.map((s, i) => ({
    label: days.filter((d) => d === days[i]).length > 1 && s.completedAt ? `${days[i]} ${new Date(s.completedAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}` : days[i] || `#${i + 1}`,
    paths: s.summary!.paths, critical: s.summary!.criticalPaths, findings: s.summary!.findings,
  }));
  const view = tab ?? (hist.length >= 2 ? "trend" : "graph");
  const score = postureScore(Object.fromEntries(SEVS.map((k) => [k, P.filter((p) => p.risk.severity === k).length])));

  const runSync = (replace = false) => conn && sync.mutate({ cid: conn.id, replace });
  const syncReplaceNeeded = (sync.error as any)?.response?.data?.details?.code === "REPLACE_REQUIRED";

  const insights: Insight[] = [];
  if (active?.stale) insights.push({ icon: RefreshCw, tone: "med", title: "The environment changed since the last scan", body: "Findings and paths describe the older environment.", cta: "Run scan now", go: () => scan.mutate(), busy: scan.isPending });
  if (conn?.status === "partial") insights.push({ icon: TriangleAlert, tone: "med", title: "Some cloud permissions are missing", body: `${conn.lastStats?.gaps.length ?? "Some"} reads were denied, so paths that depend on them may be missing.`, cta: "See what to fix", go: () => nav(`/p/${id}/connections`) });
  else if (conn?.status === "error") insights.push({ icon: TriangleAlert, tone: "crit", title: "The last cloud sync failed", body: conn.lastError ?? "Check the connection.", cta: "Open connection", go: () => nav(`/p/${id}/connections`) });
  else if (!conn && conns.isSuccess && active) insights.push({ icon: Cloud, tone: "accent", title: "Analyse your real AWS account, live", body: "Connect it with a read-only IAM role instead of importing files.", cta: "Connect AWS account", go: () => nav(`/p/${id}/connections`) });
  const topChoke = choke.data?.data[0];
  if (topChoke) insights.push({ icon: Lightbulb, tone: "ok", title: `Fix ${nm(topChoke.id)} first`, body: `It sits on ${topChoke.paths} of ${P.length} attack paths, so closing it breaks the most routes.`, cta: "See it in the graph", go: () => nav(`/p/${id}/attack-paths`) });
  if (publicRes.length) insights.push({ icon: Globe, tone: "high", title: `${publicRes.length} resource${publicRes.length === 1 ? " is" : "s are"} reachable from the internet`, body: publicRes.slice(0, 3).map((r) => r.name).join(", ") + (publicRes.length > 3 ? ", …" : ""), cta: "Review resources", go: () => nav(`/p/${id}/resources`) });
  insights.push({ icon: Sparkles, tone: "accent", title: "Ask the security advisor", body: "Get a plain-language explanation of the riskiest path and what to change.", cta: "Summarize this scan", go: () => nav(`/p/${id}/assistant?q=${encodeURIComponent("Summarize this scan")}`) });

  const steps = [
    { t: "Create a project", d: "A project holds one cloud environment.", done: list.length > 0, cta: "Create project", go: () => nav("/projects?new=1") },
    { t: "Connect your AWS account or import a file", d: "Read your AWS account with a read-only IAM role, or upload JSON.", done: list.some((p) => p.environmentName), cta: "Connect AWS account", go: () => active && nav(`/p/${active.id}/connections`), alt: { label: "Import a file instead", go: () => active && nav(`/p/${active.id}/overview`) } },
    { t: "Run your first scan", d: "Generates findings, attack paths and the graph.", done: list.some((p) => p.summary), cta: "Open project", go: () => active && nav(`/p/${active.id}/overview`) },
  ];
  const doneN = steps.filter((s) => s.done).length, next = steps.find((s) => !s.done);
  const sentence = !active ? "Create a project and connect your AWS account to see how exposure connects to your sensitive assets."
    : !S ? `${active.name} has no scan yet. Connect your AWS account or import an environment to build its graph.`
      : `${S.criticalPaths} critical of ${S.paths} attack paths across ${S.resources} resources in ${active.name}. Last scan ${ago(active.lastScanAt)}.`;

  return (
    <div className="page space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="eyebrow">Dashboard</p>
          <h1 className="mt-1 text-[1.85rem] leading-tight">Welcome back, {first}</h1>
          <p className="mt-1 max-w-2xl text-muted">{sentence}</p>
          {conn && (
            <Link to={`/p/${id}/connections`} className="mt-2 inline-flex items-center gap-2 rounded-full border border-line px-2.5 py-1 text-xs hover:bg-raised">
              <span className="h-2 w-2 rounded-full" style={{ background: toneVar[conn.status === "connected" ? "ok" : conn.status === "partial" ? "med" : conn.status === "error" ? "crit" : "muted"] }} />
              Live from {PROVIDER_LABEL[conn.provider]} · {conn.lastSyncAt ? `synced ${ago(conn.lastSyncAt)}` : "not synced yet"}
            </Link>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {!active ? (
            <Button variant="primary" onClick={() => nav("/projects?new=1")}><Plus size={14} />New project</Button>
          ) : (
            <>
              {conn ? (
                <Button variant="primary" busy={sync.isPending} onClick={() => runSync(false)}><RefreshCw size={14} />Sync now</Button>
              ) : (
                <Button variant="primary" busy={scan.isPending} disabled={!active.environmentName} onClick={() => scan.mutate()}><Play size={14} />Run new scan</Button>
              )}
              <Button onClick={() => nav(`/p/${active.id}/attack-paths`)} disabled={!S}>View attack paths</Button>
              <Button variant="ghost" onClick={() => nav(`/p/${active.id}/connections`)}><Cloud size={14} />AWS account</Button>
            </>
          )}
        </div>
      </header>
      {(scan.isError || sync.isError) && (
        <p role="alert" className="text-crit">
          {syncReplaceNeeded ? (
            <>This project already has an imported environment. Syncing replaces it. <button type="button" className="underline" onClick={() => runSync(true)}>Replace and sync</button></>
          ) : errorInfo(scan.error ?? sync.error).message}
        </p>
      )}

      {!S ? (
        <DashboardCard>
          <div className="p-5">
            <DetailHeader title="Get started" action={<span className="text-xs text-muted">{doneN} of {steps.length} complete</span>} />
            <div className="mt-3"><ProgressBar pct={(doneN / steps.length) * 100} tone="accent" label="Setup progress" /></div>
            <ol className="mt-5 space-y-5">
              {steps.map((s, i) => (
                <li key={s.t} className="flex gap-3">
                  <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${s.done ? "bg-ok text-on-brand" : s === next ? "border border-accent text-accent" : "border border-line text-muted"}`}>
                    {s.done ? <Check size={13} strokeWidth={3} /> : i + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">{s.t}</div>
                    <div className="text-muted">{s.d}</div>
                    {s === next && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        <Button variant="primary" onClick={s.go}>{s.cta}</Button>
                        {"alt" in s && s.alt && <Button variant="ghost" onClick={s.alt.go}>{s.alt.label}</Button>}
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </DashboardCard>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <DashboardCard className="p-4">
              <DetailHeader title="Critical attack paths" icon={ShieldAlert} tone="crit" />
              <div className="mt-3 flex items-end justify-between gap-2">
                <div className="dashboard-metric text-3xl font-semibold" style={{ color: S.criticalPaths ? toneVar.crit : undefined }}>{S.criticalPaths}</div>
                <DetailTag delta={delta("criticalPaths")} good="down" />
              </div>
              <div className="mt-3"><Sparkline values={hist.map((h) => h.summary!.criticalPaths)} tone="crit" label="Critical paths per scan" /></div>
              <p className="mt-1 text-xs text-muted">of {S.paths} attack paths in total</p>
            </DashboardCard>
            <DashboardCard className="p-4">
              <DetailHeader title="Attack paths" icon={RouteIcon} tone="accent" />
              <div className="mt-3 flex items-end justify-between gap-2">
                <div className="dashboard-metric text-3xl font-semibold">{S.paths}</div>
                <DetailTag delta={delta("paths")} good="down" />
              </div>
              <div className="mt-[18px]"><AllocationBar parts={pathsBySev} label="Attack paths by severity" /></div>
              <p className="mt-2 text-xs text-muted">{pathsBySev.filter((p) => p.value).map((p) => `${p.value} ${p.name.toLowerCase()}`).join(" · ") || "No paths found"}</p>
            </DashboardCard>
            <DashboardCard className="p-4">
              <DetailHeader title="Open findings" icon={ListChecks} tone="med" />
              <div className="mt-3 flex items-end justify-between gap-2">
                <div className="dashboard-metric text-3xl font-semibold">{openN}</div>
                <DetailTag delta={delta("findings")} good="down" label={`${highN} high or critical`} />
              </div>
              <div className="mt-[18px]"><ProgressBar pct={resolvedPct} tone="ok" label="Findings resolved or accepted" /></div>
              <p className="mt-2 text-xs text-muted">{F.length - openN} of {F.length} resolved or accepted</p>
            </DashboardCard>
            <DashboardCard className="p-4">
              <DetailHeader title="Internet-facing resources" icon={Globe} tone="high" />
              <div className="mt-3 flex items-end justify-between gap-2">
                <div className="dashboard-metric text-3xl font-semibold" style={{ color: publicRes.length ? toneVar.high : undefined }}>{publicRes.length}</div>
                <DetailTag delta={delta("resources")} good="none" label={`${S.resources} resources`} suffix="" />
              </div>
              <div className="mt-[18px]"><ProgressBar pct={body.length ? (publicRes.length / body.length) * 100 : 0} tone="high" label="Share of resources reachable from the internet" /></div>
              <p className="mt-2 text-xs text-muted">{body.length ? Math.round((publicRes.length / body.length) * 100) : 0}% of {body.length} resources</p>
            </DashboardCard>
          </div>

          <div className="grid gap-4 lg:grid-cols-12">
            <DashboardCard className="p-4 lg:col-span-8">
              <DetailHeader title="Risk" action={<Tabs tabs={[{ id: "trend", label: "Over time" }, { id: "graph", label: "Top attack paths" }]} value={view} onChange={setTab} />} />
              <div className="mt-3">
                {view === "trend" ? (
                  hist.length >= 2 ? (
                    <>
                      <div className="mb-2 flex flex-wrap gap-4"><ChartMarker tone="accent" label="Attack paths" /><ChartMarker tone="crit" label="Critical paths" /><ChartMarker tone="low" label="Findings" /></div>
                      <TrendChart data={trend} />
                    </>
                  ) : (
                    <div className="dashboard-dot-grid flex h-60 items-center justify-center rounded-md border border-line bg-bg/30">
                      <EmptyState title="One scan so far" body="Run another scan, or sync your AWS account again, to see how risk moves over time." />
                    </div>
                  )
                ) : (
                  <div className="dashboard-dot-grid h-60 overflow-hidden rounded-md border border-line bg-bg/30">
                    {flowData ? (
                      <>
                        {hover.tip}
                        <ReactFlow {...hover.bind} className={`ct-static ${hover.bind.className ?? ""}`} nodes={flowData.nodes} edges={flowData.edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} colorMode={theme} fitView fitViewOptions={{ padding: 0.22 }} nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} zoomOnScroll={false} zoomOnPinch={false} zoomOnDoubleClick={false} panOnDrag={false} preventScrolling={false} proOptions={{ hideAttribution: true }}>
                          <Background color="var(--graph-dots)" gap={26} />
                        </ReactFlow>
                      </>
                    ) : (
                      <EmptyState title="No attack paths" body="No exposed entry point can reach a sensitive asset in the latest scan." />
                    )}
                  </div>
                )}
              </div>
              <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
                <MetricTile label="Resources" value={S.resources} hint={conn ? `from ${PROVIDER_LABEL[conn.provider]}` : "in the environment"} />
                <MetricTile label="Findings" value={S.findings} hint={`${highN} high or critical`} tone={highN ? "high" : undefined} />
                <MetricTile label="Choke point" value={topChoke ? `${topChoke.paths} paths` : "–"} hint={topChoke ? nm(topChoke.id) : "none found"} tone={topChoke ? "ok" : undefined} />
                <MetricTile label="Last scan" value={active?.lastScanAt ? ago(active.lastScanAt) : "–"} hint={active?.stale ? "environment changed since" : "up to date"} tone={active?.stale ? "med" : undefined} />
              </div>
            </DashboardCard>

            <DashboardCard className="p-4 lg:col-span-4">
              <DetailHeader title="Findings by severity" icon={ShieldAlert} tone="high" />
              {F.length ? (
                <div className="mt-4">
                  <Donut parts={dist} total={F.length} caption="findings" />
                  <ul className="mt-4 space-y-1.5">
                    {dist.map((d) => (
                      <li key={d.k} className="flex items-center justify-between">
                        <span className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full" style={{ background: d.color }} />{d.name}</span>
                        <span className="tabular-nums text-muted">{d.value} · {Math.round((d.value / F.length) * 100)}%</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <EmptyState title="No findings" body="No security rules matched." />
              )}
            </DashboardCard>
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <DashboardCard className="p-5">
              <DetailHeader title="Security posture" icon={ShieldAlert} tone="ok" />
              <div className="mt-4"><PostureGauge score={score} /></div>
            </DashboardCard>
            <DashboardCard className="p-5">
              <DetailHeader title="AWS services" icon={Cloud} tone="accent" action={<span className="text-xs text-muted">{body.length} resources</span>} />
              <ServiceBreakdown rows={body} />
            </DashboardCard>
            <DashboardCard className="p-5">
              <DetailHeader title="Recent activity" icon={RefreshCw} tone="info" />
              <ActivityTimeline items={audit.data ?? []} />
            </DashboardCard>
          </div>

          <div className="grid gap-4 lg:grid-cols-12">
            <DashboardCard className="overflow-hidden lg:col-span-8">
              <div className="p-4 pb-2"><DetailHeader title="Top risk resources" action={<Button variant="ghost" onClick={() => nav(`/p/${id}/resources`)}>All resources<ArrowRight size={14} /></Button>} /></div>
              <DataTable
                rows={risky}
                rowKey={(x) => x.r.id}
                onRowClick={(x) => nav(`/p/${id}/resources?q=${encodeURIComponent(x.r.name)}`)}
                empty={<EmptyState title="No resources" body="Run a scan to list resources." />}
                cols={[
                  { key: "n", header: "Resource", cell: (x) => (<div><div className="font-medium">{x.r.name}</div><div className="text-xs text-muted">{x.r.subtype.replace(/_/g, " ")}{x.r.public ? " · internet-facing" : ""}</div></div>) },
                  { key: "l", header: "Risk level", cell: (x) => (x.sev ? <SeverityBadge s={x.sev} /> : <span className="text-muted">None</span>) },
                  { key: "f", header: "Findings", cell: (x) => <span className="tabular-nums">{x.r.findingCount}</span> },
                  { key: "p", header: "Paths", cell: (x) => <span className="tabular-nums">{x.r.pathCount}</span> },
                ]}
              />
            </DashboardCard>

            <DashboardCard className="p-4 lg:col-span-4">
              <DetailHeader title="Smart insights" icon={Lightbulb} tone="accent" />
              <ul className="mt-3 space-y-3">
                {insights.slice(0, 4).map((i) => (
                  <li key={i.title} className="flex gap-3 rounded-md border border-line bg-bg/30 p-3">
                    <IconBadge icon={i.icon} tone={i.tone} />
                    <div className="min-w-0 flex-1">
                      <div className="font-medium leading-snug">{i.title}</div>
                      <p className="mt-0.5 text-xs text-muted">{i.body}</p>
                      <Button variant="ghost" className="-ml-2 mt-1" busy={i.busy} onClick={i.go}>{i.cta}<ArrowRight size={13} /></Button>
                    </div>
                  </li>
                ))}
              </ul>
            </DashboardCard>
          </div>
        </>
      )}
    </div>
  );
}
