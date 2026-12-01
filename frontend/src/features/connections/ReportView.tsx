import { TriangleAlert } from "lucide-react";
import type { CollectReport } from "../../lib/types";

const TYPE_LABEL: Record<string, string> = { compute: "compute", identity: "identities", storage: "storage", database: "databases", network: "network", secret: "secrets", api: "APIs" };

/** What a read of the account found: scope, counts by type, missing permissions and caveats. */
export default function ReportView({ report }: { report: CollectReport }) {
  const { stats, gaps, warnings } = report;
  return (
    <div className="space-y-3">
      <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-[auto_1fr]">
        <dt className="text-muted">Account</dt>
        <dd className="break-all font-medium">{stats.scope}</dd>
        <dt className="text-muted">Signed in as</dt>
        <dd className="break-all font-mono text-xs">{report.identity}</dd>
        <dt className="text-muted">Resources</dt>
        <dd>
          <span className="font-medium">{stats.included}</span>
          {stats.omitted > 0 && <span className="text-muted"> (of {stats.discovered} found; {stats.omitted} lower-priority left out)</span>}
        </dd>
      </dl>
      <div className="flex flex-wrap gap-1.5" aria-label="Resources by type">
        {Object.entries(stats.byType).map(([t, n]) => (
          <span key={t} className="rounded-full border border-line px-2 py-0.5 text-xs tabular-nums">
            {n} {TYPE_LABEL[t] ?? t}
          </span>
        ))}
      </div>
      {gaps.length > 0 && (
        <div role="alert" className="rounded-md border border-med/40 bg-med/10 p-3">
          <div className="flex items-center gap-2 font-medium text-med">
            <TriangleAlert size={15} aria-hidden="true" />
            {gaps.length} permission{gaps.length === 1 ? " is" : "s are"} missing
          </div>
          <p className="mt-1 text-xs text-muted">Everything else was read. Attack paths that depend on this data may be missing. Add these to the read-only identity, then test again.</p>
          <ul className="mt-2 space-y-1">
            {gaps.map((g) => (
              <li key={g.api} className="text-xs">
                <code className="rounded bg-raised px-1.5 py-0.5 font-mono">{g.api}</code>
                <span className="ml-2 text-muted">{g.reason}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {warnings.length > 0 && (
        <details className="rounded-md border border-line p-3">
          <summary className="cursor-pointer font-medium">{warnings.length} note{warnings.length === 1 ? "" : "s"} about this analysis</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-muted">
            {warnings.map((w) => <li key={w}>{w}</li>)}
          </ul>
        </details>
      )}
    </div>
  );
}
