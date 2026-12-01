import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { AllocationBar, DetailTag, MetricTile, ProgressBar, Sparkline } from "../components/dashboard";
import { PrefsProvider } from "../lib/prefs";

describe("dashboard primitives", () => {
  it("colours a change by whether it is good, not by its direction", () => {
    const { rerender } = render(<DetailTag delta={-3} good="down" />);
    expect(screen.getByLabelText(/down 3/).getAttribute("style")).toContain("--color-ok"); // fewer attack paths is good news
    rerender(<DetailTag delta={2} good="down" />);
    expect(screen.getByLabelText(/up 2/).getAttribute("style")).toContain("--color-crit");
    rerender(<DetailTag delta={0} good="down" />);
    expect(screen.getByLabelText(/no change/)).toBeTruthy();
    rerender(<DetailTag delta={null} good="down" />);
    expect(screen.getByText("First scan")).toBeTruthy();
  });
  it("describes charts to assistive technology", () => {
    render(<><Sparkline values={[3, 5, 2]} label="Critical paths per scan" /><AllocationBar label="Attack paths by severity" parts={[{ name: "Critical", tone: "crit", value: 2 }, { name: "High", tone: "high", value: 0 }]} /><ProgressBar pct={140} label="Resolved" /></>);
    expect(screen.getByLabelText("Critical paths per scan: 3, 5, 2")).toBeTruthy();
    expect(screen.getByLabelText("Attack paths by severity: 2 Critical")).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("100"); // clamped
  });
  it("a single scan draws a quiet baseline instead of a misleading line", () => {
    render(<Sparkline values={[4]} label="Paths" />);
    expect(screen.getByLabelText("Paths: one scan so far")).toBeTruthy();
  });
  it("shows a metric tile", () => {
    render(<MetricTile label="Findings" value={12} hint="3 high" />);
    expect(screen.getByText("12")).toBeTruthy();
  });
});

/* ---- Home smoke test with the data hooks stubbed ---- */
const H = vi.hoisted(() => {
  const idle = { mutate: vi.fn(), isPending: false, isError: false, error: null, reset: vi.fn() };
  return {
    idle,
    state: { conns: [] as any[] },
    summary: { resources: 30, findings: 8, paths: 5, criticalPaths: 2 },
  };
});
vi.mock("../lib/auth", () => ({ useAuth: () => ({ user: { name: "Ada Lovelace" } }) }));
vi.mock("../lib/queries", () => {
  const res = (data: any) => ({ data: { data } });
  const project = { id: "p1", name: "Prod", provider: "aws", environmentName: "AWS 1111", lastScanAt: new Date().toISOString(), summary: H.summary, stale: false };
  return {
    useProjects: () => ({ data: [project], isLoading: false, error: null, refetch: vi.fn() }),
    useScans: () => ({ data: [{ id: "a", completedAt: "2026-11-01T10:00:00Z", summary: { resources: 28, findings: 9, paths: 7, criticalPaths: 3 } }, { id: "b", completedAt: "2026-11-05T10:00:00Z", summary: H.summary }] }),
    useResult: (_id: string, k: string) =>
      k === "findings" ? res([{ ruleId: "R1", resourceId: "r1", severity: "critical" }, { ruleId: "R2", resourceId: "r2", severity: "high" }, { ruleId: "R3", resourceId: "r3", severity: "low" }])
      : k === "resources" ? res([{ id: "r1", name: "orders-db", type: "database", subtype: "rds", public: true, criticality: "high", findingCount: 2, pathCount: 3 }, { id: "r2", name: "web", type: "compute", subtype: "ec2", public: false, criticality: "medium", findingCount: 1, pathCount: 1 }])
      : k === "graph" ? res({ nodes: [], edges: [] })
      : k === "choke-points" ? res([{ id: "r1", paths: 4 }])
      : res([]),
    useFindingStates: () => ({ data: [{ ruleId: "R3", resourceId: "r3", status: "resolved" }] }),
    useRunScan: () => H.idle,
    useSyncConnection: () => H.idle,
    useConnections: () => ({ data: H.state.conns, isSuccess: true }),
    useAuditLogs: () => ({ data: [{ id: "1", action: "scan.run", createdAt: new Date().toISOString(), user: { name: "Ada Lovelace" } }, { id: "2", action: "connection.sync_failed", createdAt: new Date().toISOString(), user: { name: "Ada Lovelace" } }] }),
  };
});

describe("Home dashboard", () => {
  const renderHome = async () => {
    const { default: Home } = await import("../features/home/Home");
    return render(<PrefsProvider><MemoryRouter><Home /></MemoryRouter></PrefsProvider>);
  };
  it("shows the summary cards, severity breakdown, resources and insights from real data", async () => {
    H.state.conns = [];
    await renderHome();
    expect(screen.getByText("Welcome back, Ada")).toBeTruthy();
    for (const t of ["Critical attack paths", "Attack paths", "Open findings", "Internet-facing resources", "Findings by severity", "Top risk resources", "Smart insights", "Security posture", "AWS services", "Recent activity"])
      expect(screen.getAllByText(t).length).toBeGreaterThan(0);
    expect(screen.getByLabelText("Findings resolved or accepted").getAttribute("aria-valuenow")).toBe("33"); // 1 of 3 resolved
    expect(screen.getAllByText("orders-db").length).toBeGreaterThan(0);
    expect(screen.getByText("Fix orders-db first")).toBeTruthy(); // the choke point
    expect(screen.getByText(/1 resource is reachable from the internet/)).toBeTruthy();
    expect(screen.getByText("Connect AWS account")).toBeTruthy(); // no live connection yet
    // 2 critical paths in the stub environment would normally score; the gauge states its score and grade in words too
    expect(screen.getByRole("img", { name: /Posture score \d+ out of 100, grade [A-F]/ })).toBeTruthy();
    expect(screen.getByText("EC2 instances")).toBeTruthy();
    expect(screen.getByText("Scan run")).toBeTruthy(); // the activity timeline uses plain labels
    expect(screen.getByText("AWS sync failed")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Run new scan/ })).toBeTruthy();
  });
  it("switches to live-sync actions and flags missing permissions when a cloud account is connected", async () => {
    H.state.conns = [{ id: "c1", provider: "aws", name: "Prod", status: "partial", lastSyncAt: new Date().toISOString(), lastError: null, lastStats: { gaps: [{ api: "x", reason: "y" }, { api: "z", reason: "w" }], warnings: [], stats: {}, identity: "" } }];
    await renderHome();
    expect(screen.getByRole("button", { name: /Sync now/ })).toBeTruthy();
    expect(screen.getByText(/Live from AWS/)).toBeTruthy();
    expect(screen.getByText("Some cloud permissions are missing")).toBeTruthy();
    expect(screen.getByText(/2 reads were denied/)).toBeTruthy();
  });
});
