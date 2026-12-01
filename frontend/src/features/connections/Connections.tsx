import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Cloud, Plug, RefreshCw, Trash2 } from "lucide-react";
import { errorInfo } from "../../lib/api";
import { ago } from "../../lib/format";
import { useDocumentTitle } from "../../lib/useDocumentTitle";
import { useConnections, useDeleteConnection, useProject, useSetupGuide, useSyncConnection } from "../../lib/queries";
import type { Connection } from "../../lib/types";
import { Button, EmptyState, ErrorState, Loading, Modal, PageHeader } from "../../components/ui";
import { DashboardCard, DetailHeader, IconBadge, toneVar } from "../../components/dashboard";
import ConnectDialog from "./ConnectDialog";
import ReportView from "./ReportView";
import { PROVIDER_LONG, STATUS_LABEL, STATUS_TONE } from "./meta";

const REVOKE = "Delete the CloudFormation stack (or the CloudTraceReadOnly role). Access ends immediately; sessions already issued expire within an hour. If you used access keys, deactivate the key in IAM.";

function Access({ projectId, c }: { projectId: string; c: Connection }) {
  const guide = useSetupGuide(projectId, c.provider);
  return (
    <DashboardCard className="p-4">
      <DetailHeader title="Access and revocation" />
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div className="rounded-md border border-line p-3">
          <div className="mb-1 font-medium">CloudTrace reads</div>
          <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted">{(guide.data?.reads ?? []).map((r) => <li key={r}>{r}</li>)}</ul>
        </div>
        <div className="rounded-md border border-line p-3">
          <div className="mb-1 font-medium text-crit">It can never</div>
          <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted">{(guide.data?.never ?? []).map((r) => <li key={r}>{r}</li>)}</ul>
        </div>
      </div>
      <p className="mt-3 text-xs text-muted"><span className="font-medium text-fg">To revoke access:</span> {REVOKE} Then remove the connection here, which deletes the stored credentials.</p>
    </DashboardCard>
  );
}

export default function Connections() {
  const id = useParams().projectId!;
  useDocumentTitle("AWS account");
  const project = useProject(id), conns = useConnections(id), sync = useSyncConnection(id), del = useDeleteConnection(id);
  const [dialog, setDialog] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (project.isLoading || conns.isLoading) return <Loading />;
  if (project.error || conns.error) return <ErrorState message={errorInfo(project.error ?? conns.error).message} onRetry={() => { project.refetch(); conns.refetch(); }} />;

  const p = project.data!, c = conns.data?.[0];
  const needsReplace = (sync.error as any)?.response?.data?.details?.code === "REPLACE_REQUIRED";
  const result = sync.data as { scan?: { summary?: { resources: number; paths: number; criticalPaths: number } } } | undefined;
  const tone = c ? STATUS_TONE[c.status] : "muted";

  return (
    <div className="page space-y-5">
      <PageHeader
        title="AWS account"
        sub="Read your AWS account with a read-only role and keep the attack paths current."
        actions={!c && <Button variant="primary" onClick={() => setDialog(true)}><Plug size={14} />Connect AWS account</Button>}
      />

      {!c ? (
        <DashboardCard className="p-6">
          <EmptyState title="No AWS account connected" body="You create one read-only IAM role in your AWS account, CloudTrace tests it, then analyses what it can see. Nothing is ever changed." />
          <div className="mt-2 flex flex-wrap justify-center gap-2">
            <Button variant="primary" onClick={() => setDialog(true)}><Plug size={14} />Connect AWS account</Button>
          </div>
        </DashboardCard>
      ) : (
        <>
          <DashboardCard className="p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <IconBadge icon={Cloud} tone="accent" />
                <div>
                  <h2 className="text-lg font-semibold leading-tight">{c.name}</h2>
                  <div className="text-xs text-muted">{PROVIDER_LONG[c.provider]}</div>
                </div>
              </div>
              <span className="inline-flex items-center gap-2 rounded-full border border-line px-3 py-1 text-xs">
                <span className="h-2 w-2 rounded-full" style={{ background: toneVar[tone === "med" ? "med" : tone] }} />
                {STATUS_LABEL[c.status]}
              </span>
            </div>
            <dl className="mt-4 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
              <dt className="text-muted">Last sync</dt><dd>{c.lastSyncAt ? ago(c.lastSyncAt) : "Never"}</dd>
              {c.lastStats && <><dt className="text-muted">Scope</dt><dd className="break-all">{c.lastStats.stats.scope}</dd></>}
              <dt className="text-muted">Project environment</dt><dd>{p.environmentName ?? "None yet"}</dd>
              <dt className="text-muted">Credential</dt><dd>{c.hasSecret ? "Stored encrypted, never shown" : "None stored (assumes a role)"}</dd>
            </dl>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="primary" busy={sync.isPending} onClick={() => sync.mutate({ cid: c.id })}><RefreshCw size={14} />Sync now</Button>
              <Button onClick={() => setConfirmDelete(true)}><Trash2 size={14} />Remove connection</Button>
            </div>
            {sync.isPending && <p role="status" className="mt-3 text-sm text-muted">Reading the account. Large accounts can take a few minutes.</p>}
            {sync.isError && !needsReplace && <p role="alert" className="mt-3 rounded-md border border-crit/40 bg-crit/10 p-3 text-crit">{errorInfo(sync.error).message}</p>}
            {sync.isSuccess && result?.scan?.summary && (
              <p role="status" className="mt-3 rounded-md border border-ok/40 bg-ok/10 p-3">
                Synced: {result.scan.summary.resources} resources, {result.scan.summary.paths} attack paths ({result.scan.summary.criticalPaths} critical).{" "}
                <Link to={`/p/${id}/attack-paths`} className="underline">View attack paths</Link> · <Link to="/home" className="underline">Dashboard</Link>
              </p>
            )}
            {!sync.isError && c.status === "error" && c.lastError && <p role="alert" className="mt-3 rounded-md border border-crit/40 bg-crit/10 p-3 text-crit">{c.lastError}</p>}
          </DashboardCard>

          {c.lastStats && (
            <DashboardCard className="p-4">
              <DetailHeader title="Last read of the account" />
              <div className="mt-3"><ReportView report={c.lastStats} /></div>
            </DashboardCard>
          )}
          <Access projectId={id} c={c} />
        </>
      )}

      {dialog && <ConnectDialog projectId={id} hasEnvironment={!!p.environmentName} onClose={() => setDialog(false)} />}

      {needsReplace && c && (
        <Modal title="Replace the imported environment?" onClose={() => sync.reset()}>
          <p className="text-muted">This project already has an environment that was imported from a file. Syncing replaces it with what is read from {PROVIDER_LONG[c.provider]}. Earlier scans are kept.</p>
          <div className="mt-4 flex justify-end gap-2">
            <Button onClick={() => sync.reset()}>Cancel</Button>
            <Button variant="primary" busy={sync.isPending} onClick={() => sync.mutate({ cid: c.id, replace: true })}>Replace and sync</Button>
          </div>
        </Modal>
      )}
      {confirmDelete && c && (
        <Modal title="Remove this connection?" onClose={() => setConfirmDelete(false)}>
          <p className="text-muted">The stored credentials are deleted and syncing stops. The analysed environment and scan history stay. Remember to also remove the read-only identity in your cloud.</p>
          {del.isError && <p role="alert" className="mt-2 text-crit">{errorInfo(del.error).message}</p>}
          <div className="mt-4 flex justify-end gap-2">
            <Button onClick={() => setConfirmDelete(false)}>Cancel</Button>
            <Button variant="danger" busy={del.isPending} onClick={() => del.mutate(c.id, { onSuccess: () => setConfirmDelete(false) })}>Remove</Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
