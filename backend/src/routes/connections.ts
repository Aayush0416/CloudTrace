import crypto from "crypto";
import { Router, type Request } from "express";
import { prisma } from "../db";
import { audit, heavyLimiter, HttpError, userId } from "../middleware";
import { parseEnvironment } from "../services/parser";
import { runScan } from "../services/scanRunner";
import {
  CloudError, KeyMissingError, PROVIDERS, collect, connectionInput, decryptSecret, encryptSecret,
  setupGuide, splitConnection, type CollectResult, type Provider,
} from "../services/cloud";
import { awsSdkGatewayIdentity } from "../services/cloud/identity";

/** Mounted by the projects router (already authenticated) at /api/projects/:id/connections. */
const r = Router({ mergeParams: true });

interface ConnRow {
  id: string; projectId: string; provider: string; name: string; config: any; secret: string | null;
  status: string; lastSyncAt: Date | null; lastError: string | null; lastStats: any; createdAt: Date;
}

const owned = async (req: Request) => {
  const p = await prisma.project.findFirst({ where: { id: String(req.params.id), ownerId: userId(req) } });
  if (!p) throw new HttpError(404, "Project not found");
  return p;
};
const loadConn = async (req: Request, projectId: string): Promise<ConnRow> => {
  const c = (await prisma.cloudConnection.findFirst({ where: { id: String(req.params.cid), projectId } })) as ConnRow | null;
  if (!c) throw new HttpError(404, "Connection not found");
  return c;
};

/** Everything the browser may see. The encrypted secret never leaves the server; only whether one exists. */
const view = (c: ConnRow) => ({
  id: c.id, provider: c.provider, name: c.name, config: c.config, hasSecret: !!c.secret,
  status: c.status, lastSyncAt: c.lastSyncAt, lastError: c.lastError, lastStats: c.lastStats, createdAt: c.createdAt,
});
const resultView = (x: CollectResult) => ({
  identity: x.identity, stats: x.stats, gaps: x.gaps, warnings: x.warnings,
});

const withTimeout = <T>(p: Promise<T>, ms: number, msg: string) =>
  new Promise<T>((res, rej) => {
    const t = setTimeout(() => rej(new CloudError(msg)), ms);
    p.then((v) => { clearTimeout(t); res(v); }, (e) => { clearTimeout(t); rej(e); });
  });
const SYNC_TIMEOUT_MS = 5 * 60_000;
const syncing = new Set<string>(); // connection ids with a sync in flight (single-process guard)

const parseInput = (body: unknown) => {
  const parsed = connectionInput.safeParse(body);
  if (!parsed.success) {
    const i = parsed.error.issues[0];
    throw new HttpError(422, `${i.path.slice(1).join(".") || "input"}: ${i.message}`.replace(/^input: /, ""));
  }
  return parsed.data;
};

/** One-time ExternalId, the exact permissions, and ready-to-run setup artifacts for a provider. */
r.get("/setup/:provider", async (req, res) => {
  await owned(req);
  const provider = String(req.params.provider) as Provider;
  if (!PROVIDERS.includes(provider)) throw new HttpError(404, "Unknown provider");
  const externalId = `ct-${crypto.randomBytes(16).toString("hex")}`;
  const trustedAccountId = provider === "aws" ? await awsSdkGatewayIdentity() : null;
  res.json({ ...setupGuide(provider, { trustedAccountId, externalId }), externalId, trustedAccountId, encryptionAvailable: !!(process.env.CONNECTION_KEY || process.env.NODE_ENV !== "production") });
});

r.get("/", async (req, res) => {
  const p = await owned(req);
  const rows = (await prisma.cloudConnection.findMany({ where: { projectId: p.id }, orderBy: { createdAt: "asc" } })) as ConnRow[];
  res.json(rows.map(view));
});

/** Preflight: reads the account exactly as a sync would, stores nothing, and reports what was found and what was missing. */
r.post("/test", heavyLimiter, async (req, res) => {
  await owned(req);
  const input = parseInput(req.body);
  const { config, secret } = splitConnection(input);
  try {
    const out = await withTimeout(collect(input.provider, config, secret), SYNC_TIMEOUT_MS, "The account took too long to read. Try fewer regions.");
    res.json(resultView(out));
  } catch (e) {
    throw new HttpError(422, e instanceof Error ? e.message : "Could not read the account");
  }
});

r.post("/", async (req, res) => {
  const p = await owned(req);
  const input = parseInput(req.body);
  // A project analyses one environment, so it has one live source. Use another project for another account.
  if ((await prisma.cloudConnection.count({ where: { projectId: p.id } })) >= 1)
    throw new HttpError(409, "This project already has a cloud connection. Remove it first, or create another project for a second account.");
  const { config, secret } = splitConnection(input);
  const id = crypto.randomUUID();
  let sealed: string | null = null;
  try {
    sealed = secret ? encryptSecret(secret, id) : null;
  } catch (e) {
    if (e instanceof KeyMissingError) throw new HttpError(503, e.message);
    throw e;
  }
  const row = (await prisma.cloudConnection.create({
    data: { id, projectId: p.id, provider: input.provider, name: input.name, config: config as any, secret: sealed },
  })) as ConnRow;
  await audit(req, "connection.create", p.id, { connectionId: id, provider: input.provider, name: input.name });
  res.status(201).json(view(row));
});

r.post("/:cid/sync", heavyLimiter, async (req, res) => {
  const p = await owned(req);
  const c = await loadConn(req, p.id);
  // Replacing an environment that came from somewhere else (an import, a different source) must be a deliberate choice.
  if (p.environment && !c.lastSyncAt && req.body?.replace !== true)
    throw new HttpError(409, "This project already has an imported environment. Syncing replaces it.", { code: "REPLACE_REQUIRED" } as any);
  if (syncing.has(c.id)) throw new HttpError(409, "A sync is already running for this connection.");
  syncing.add(c.id);
  try {
    let result: CollectResult;
    try {
      const secret = c.secret ? decryptSecret(c.secret, c.id) : null;
      result = await withTimeout(collect(c.provider as Provider, c.config, secret), SYNC_TIMEOUT_MS, "The account took too long to read. Try fewer regions.");
    } catch (e) {
      const message = e instanceof Error ? e.message : "Sync failed";
      const updated = (await prisma.cloudConnection.update({ where: { id: c.id }, data: { status: "error", lastError: message.slice(0, 500) } })) as ConnRow;
      await audit(req, "connection.sync_failed", p.id, { connectionId: c.id, provider: c.provider, reason: message.slice(0, 200) });
      res.status(502).json({ error: message, connection: view(updated) });
      return;
    }
    const env = parseEnvironment(result.environment); // the engine's own validation is the last line of defence
    await prisma.project.update({ where: { id: p.id }, data: { environment: env as any, environmentUpdatedAt: new Date(), provider: c.provider } });
    const { scan, summary } = await runScan(p.id, env);
    const updated = (await prisma.cloudConnection.update({
      where: { id: c.id },
      data: { status: result.gaps.length ? "partial" : "connected", lastSyncAt: new Date(), lastError: null, lastStats: resultView(result) as any },
    })) as ConnRow;
    await audit(req, "connection.sync", p.id, { connectionId: c.id, provider: c.provider, scanId: scan.id, ...result.stats, gaps: result.gaps.length, ...(summary ?? {}) });
    res.json({ connection: view(updated), scan: { id: scan.id, completedAt: scan.completedAt, summary }, ...resultView(result) });
  } finally {
    syncing.delete(c.id);
  }
});

r.delete("/:cid", async (req, res) => {
  const p = await owned(req);
  const c = await loadConn(req, p.id);
  await prisma.cloudConnection.delete({ where: { id: c.id } });
  await audit(req, "connection.delete", p.id, { connectionId: c.id, provider: c.provider, name: c.name });
  res.status(204).end();
});

export default r;
