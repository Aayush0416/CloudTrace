import { useEffect, useState } from "react";
import { Check, Copy, Download, ShieldCheck } from "lucide-react";
import { errorInfo } from "../../lib/api";
import { useCreateConnection, useSetupGuide, useSyncConnection, useTestConnection } from "../../lib/queries";
import type { CollectReport, ConnectionInput, SetupArtifact } from "../../lib/types";
import { Button, Field, Modal, inputCls } from "../../components/ui";
import ReportView from "./ReportView";

const REGIONS = ["us-east-1", "us-east-2", "us-west-1", "us-west-2", "ca-central-1", "eu-west-1", "eu-west-2", "eu-west-3", "eu-central-1", "eu-north-1", "ap-south-1", "ap-southeast-1", "ap-southeast-2", "ap-northeast-1", "ap-northeast-2", "sa-east-1"];

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      variant="ghost"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          /* clipboard unavailable: the text is still selectable */
        }
      }}
    >
      {done ? <Check size={13} /> : <Copy size={13} />}
      {done ? "Copied" : label}
    </Button>
  );
}

function Artifact({ a }: { a: SetupArtifact }) {
  const download = () => {
    const url = URL.createObjectURL(new Blob([a.content], { type: "text/plain" }));
    const el = Object.assign(document.createElement("a"), { href: url, download: a.filename });
    el.click();
    URL.revokeObjectURL(url);
  };
  return (
    <details className="rounded-md border border-line">
      <summary className="flex cursor-pointer items-center justify-between gap-2 px-3 py-2">
        <span className="font-medium">{a.label}</span>
        <code className="text-xs text-muted">{a.filename}</code>
      </summary>
      <div className="border-t border-line">
        <div className="flex justify-end gap-1 px-2 pt-1">
          <CopyButton text={a.content} />
          <Button variant="ghost" onClick={download}><Download size={13} />Download</Button>
        </div>
        <pre tabIndex={0} className="max-h-64 overflow-auto px-3 pb-3 font-mono text-xs leading-relaxed">{a.content}</pre>
      </div>
    </details>
  );
}

const Steps = ({ n }: { n: 0 | 1 }) => (
  <ol className="mb-4 flex gap-2 text-xs" aria-label="Progress">
    {["Set up access in AWS", "Connect and test"].map((t, i) => (
      <li key={t} aria-current={i === n ? "step" : undefined} className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 ${i === n ? "border-accent text-heading" : i < n ? "border-line text-muted" : "border-line/60 text-muted/70"}`}>
        <span className={`flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-semibold ${i < n ? "bg-ok text-on-brand" : "bg-raised"}`}>{i < n ? <Check size={10} strokeWidth={3} /> : i + 1}</span>
        {t}
      </li>
    ))}
  </ol>
);

/** Connects an AWS account: set up a read-only role, then test and save. */
export default function ConnectDialog({ projectId, hasEnvironment, onClose }: { projectId: string; hasEnvironment: boolean; onClose: () => void }) {
  const [step, setStep] = useState<0 | 1>(0);
  const guide = useSetupGuide(projectId, "aws");
  const test = useTestConnection(projectId), create = useCreateConnection(projectId), sync = useSyncConnection(projectId);

  const [name, setName] = useState("");
  const [authType, setAuthType] = useState<"role" | "keys">("role");
  const [roleArn, setRoleArn] = useState(""), [externalId, setExternalId] = useState("");
  const [regions, setRegions] = useState<string[]>(["us-east-1"]), [customRegion, setCustomRegion] = useState("");
  const [accessKeyId, setAccessKeyId] = useState(""), [secretAccessKey, setSecretAccessKey] = useState("");
  const [report, setReport] = useState<CollectReport | null>(null);
  const [replace, setReplace] = useState(false);
  const [saveError, setSaveError] = useState("");

  useEffect(() => {
    if (guide.data?.externalId) setExternalId((x) => x || guide.data!.externalId);
  }, [guide.data]);

  /** Any edit invalidates a previous test, because the result no longer describes what would be saved. */
  const touch = <T,>(set: (v: T) => void) => (v: T) => { setReport(null); setSaveError(""); set(v); };

  const input = (): ConnectionInput => {
    const nm = name.trim() || "AWS account";
    return authType === "role"
      ? { provider: "aws", name: nm, config: { authType, roleArn: roleArn.trim(), externalId: externalId.trim(), regions } }
      : { provider: "aws", name: nm, config: { authType, regions }, secret: { accessKeyId: accessKeyId.trim(), secretAccessKey: secretAccessKey.trim() } };
  };
  const ready = regions.length > 0 && (authType === "role" ? !!roleArn.trim() && !!externalId.trim() : !!accessKeyId.trim() && !!secretAccessKey.trim());
  const needsKey = authType === "keys";

  const runTest = () => test.mutate(input(), { onSuccess: setReport });
  const save = async (andSync: boolean) => {
    setSaveError("");
    try {
      const c = await create.mutateAsync(input());
      if (andSync) await sync.mutateAsync({ cid: c.id, replace: hasEnvironment ? replace : false }).catch(() => undefined); // a failed sync is shown on the connection itself
      onClose();
    } catch (e) {
      setSaveError(errorInfo(e).message);
    }
  };
  const addRegion = () => {
    const r = customRegion.trim().toLowerCase();
    if (/^[a-z]{2}(-[a-z]+)+-\d$/.test(r) && !regions.includes(r) && regions.length < 8) touch(setRegions)([...regions, r]);
    setCustomRegion("");
  };

  return (
    <Modal title="Connect an AWS account" onClose={onClose} xwide>
      <Steps n={step} />

      {step === 0 && (
        <div className="space-y-4">
          {guide.isLoading && <p className="text-muted">Preparing instructions…</p>}
          {guide.error && <p role="alert" className="text-crit">{errorInfo(guide.error).message}</p>}
          {guide.data && (
            <>
              <p className="text-muted">{guide.data.summary}</p>
              <div className="grid gap-2 rounded-md border border-line bg-bg/40 p-3 sm:grid-cols-2">
                <div><div className="text-xs text-muted">External id (unique to this connection)</div><div className="flex items-center gap-1"><code className="break-all font-mono text-xs">{guide.data.externalId}</code><CopyButton text={guide.data.externalId} /></div></div>
                <div><div className="text-xs text-muted">Trusted account id (CloudTrace's AWS account)</div>{guide.data.trustedAccountId ? <div className="flex items-center gap-1"><code className="font-mono text-xs">{guide.data.trustedAccountId}</code><CopyButton text={guide.data.trustedAccountId} /></div> : <div className="text-xs text-med">Not configured on this server. Ask the CloudTrace administrator, or use access keys.</div>}</div>
              </div>
              <ol className="list-decimal space-y-2 pl-5">{guide.data.steps.map((s) => <li key={s}>{s}</li>)}</ol>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-md border border-line p-3"><div className="mb-1 flex items-center gap-1.5 font-medium"><ShieldCheck size={14} className="text-ok" aria-hidden="true" />CloudTrace reads</div><ul className="list-disc space-y-0.5 pl-5 text-xs text-muted">{guide.data.reads.map((r) => <li key={r}>{r}</li>)}</ul></div>
                <div className="rounded-md border border-line p-3"><div className="mb-1 font-medium text-crit">It can never</div><ul className="list-disc space-y-0.5 pl-5 text-xs text-muted">{guide.data.never.map((r) => <li key={r}>{r}</li>)}</ul></div>
              </div>
              <div className="space-y-2">{guide.data.artifacts.map((a) => <Artifact key={a.filename} a={a} />)}</div>
            </>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="primary" disabled={!guide.data} onClick={() => setStep(1)}>I have set this up, continue</Button>
          </div>
        </div>
      )}

      {step === 1 && (
        <div className="space-y-4">
          <Field label="Connection name"><input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="AWS account" maxLength={80} /></Field>

          <div role="radiogroup" aria-label="How CloudTrace signs in" className="flex gap-4">
            {([["role", "Read-only role (recommended)"], ["keys", "Access keys"]] as const).map(([v, l]) => (
              <label key={v} className="flex items-center gap-2"><input type="radio" name="auth" checked={authType === v} onChange={() => touch(setAuthType)(v)} />{l}</label>
            ))}
          </div>
          {authType === "role" ? (
            <>
              <Field label="Role ARN"><input className={inputCls} value={roleArn} onChange={(e) => touch(setRoleArn)(e.target.value)} placeholder="arn:aws:iam::123456789012:role/CloudTraceReadOnly" spellCheck={false} /></Field>
              <Field label="External id"><input className={`${inputCls} font-mono`} value={externalId} onChange={(e) => touch(setExternalId)(e.target.value)} spellCheck={false} /></Field>
            </>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Access key id"><input className={`${inputCls} font-mono`} value={accessKeyId} onChange={(e) => touch(setAccessKeyId)(e.target.value)} autoComplete="off" spellCheck={false} /></Field>
              <Field label="Secret access key"><input className={`${inputCls} font-mono`} type="password" value={secretAccessKey} onChange={(e) => touch(setSecretAccessKey)(e.target.value)} autoComplete="off" /></Field>
            </div>
          )}
          <fieldset>
            <legend className="mb-1 text-muted">Regions to scan (up to 8)</legend>
            <div className="flex flex-wrap gap-1.5">
              {[...new Set([...REGIONS, ...regions])].map((r) => (
                <label key={r} className={`cursor-pointer rounded-full border px-2.5 py-1 text-xs ${regions.includes(r) ? "border-accent bg-accent/10 text-heading" : "border-line text-muted hover:text-fg"}`}>
                  <input type="checkbox" className="sr-only" checked={regions.includes(r)} onChange={() => touch(setRegions)(regions.includes(r) ? regions.filter((x) => x !== r) : regions.length < 8 ? [...regions, r] : regions)} />
                  {r}
                </label>
              ))}
            </div>
            <div className="mt-2 flex gap-2"><input className={`${inputCls} max-w-56`} value={customRegion} onChange={(e) => setCustomRegion(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addRegion(); } }} placeholder="Another region, e.g. me-south-1" aria-label="Add another region" /><Button onClick={addRegion}>Add</Button></div>
          </fieldset>

          {needsKey && guide.data && !guide.data.encryptionAvailable && (
            <p role="alert" className="rounded-md border border-med/40 bg-med/10 p-3 text-xs text-med">This server has no CONNECTION_KEY, so it cannot store credentials. Use the read-only role option instead.</p>
          )}
          {needsKey && <p className="text-xs text-muted">The credential is sent over your connection once, stored encrypted, and never shown again.</p>}

          {test.error && <p role="alert" className="rounded-md border border-crit/40 bg-crit/10 p-3 text-crit">{errorInfo(test.error).message}</p>}
          {report && <div className="rounded-md border border-line p-3"><ReportView report={report} /></div>}
          {report && hasEnvironment && (
            <label className="flex items-start gap-2 text-xs"><input type="checkbox" className="mt-0.5" checked={replace} onChange={(e) => setReplace(e.target.checked)} />This project already has an imported environment. Syncing replaces it with what was read from AWS.</label>
          )}
          {saveError && <p role="alert" className="text-crit">{saveError}</p>}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button variant="ghost" onClick={() => setStep(0)}>Back</Button>
            <div className="flex flex-wrap gap-2">
              <Button busy={test.isPending} disabled={!ready} onClick={runTest}>{report ? "Test again" : "Test connection"}</Button>
              <Button busy={create.isPending} disabled={!report} onClick={() => save(false)}>Save</Button>
              <Button variant="primary" busy={create.isPending || sync.isPending} disabled={!report || (hasEnvironment && !replace)} onClick={() => save(true)}>Save and sync</Button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
