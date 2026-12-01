import { LIMITS } from "../parser";
import type { Action, Criticality, EdgeKind, Gap, ResourceIn } from "./types";

const RANK: Record<Action, number> = { read: 1, write: 2, admin: 3 };
const clip = (s: string, n = 200) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Collects resources from a cloud and turns them into a valid, bounded environment. */
export class EnvBuilder {
  private res = new Map<string, ResourceIn>();
  warnings: string[] = [];
  gaps: Gap[] = [];

  constructor(private provider: string) {}

  has = (id: string) => this.res.has(id);
  get = (id: string) => this.res.get(id);
  all = () => [...this.res.values()];

  add(r: Partial<ResourceIn> & Pick<ResourceIn, "id" | "type" | "subtype" | "name">): ResourceIn {
    const existing = this.res.get(r.id);
    if (existing) return existing;
    const full: ResourceIn = {
      provider: this.provider,
      public: false,
      criticality: "low",
      properties: {},
      permissions: [],
      relationships: [],
      ...r,
      name: clip(r.name || r.id),
    };
    this.res.set(full.id, full);
    return full;
  }

  link(from: string, type: EdgeKind, target: string) {
    const r = this.res.get(from);
    if (!r || from === target) return;
    if (!r.relationships.some((x) => x.type === type && x.target === target)) r.relationships.push({ type, target });
  }

  /** Records a permission, keeping only the strongest action per target so the link budget is not wasted on parallel edges. */
  grant(from: string, action: Action, target: string) {
    const r = this.res.get(from);
    if (!r || from === target) return;
    const have = r.permissions.find((p) => p.target === target);
    if (!have) r.permissions.push({ action, target });
    else if (RANK[action] > RANK[have.action]) have.action = action;
  }

  warn(m: string) {
    if (!this.warnings.includes(m)) this.warnings.push(m);
  }
  gap(api: string, reason: string) {
    if (!this.gaps.some((g) => g.api === api)) this.gaps.push({ api, reason: clip(reason, 160) });
  }

  /** Drops dangling references, trims to the engine's limits (keeping the most security-relevant resources) and validates shape. */
  build(name: string): { name: string; provider: any; resources: ResourceIn[]; omitted: number; discovered: number } {
    const discovered = this.res.size;
    let list = this.all();
    let omitted = 0;
    if (list.length > LIMITS.resources) {
      const referenced = new Set<string>();
      for (const r of list) {
        r.relationships.forEach((x) => referenced.add(x.target));
        r.permissions.forEach((x) => referenced.add(x.target));
        (Array.isArray(r.properties.securityGroups) ? (r.properties.securityGroups as string[]) : []).forEach((x) => referenced.add(x));
      }
      const score = (r: ResourceIn) =>
        (r.public ? 100 : 0) +
        ({ database: 60, secret: 55, storage: 50, api: 50, compute: 45, identity: 30, network: 10 }[r.type] ?? 0) +
        (referenced.has(r.id) ? 40 : 0) +
        (r.permissions.length ? 20 : 0) +
        ({ critical: 30, high: 20, medium: 10, low: 0 }[r.criticality] ?? 0);
      list = [...list].sort((a, b) => score(b) - score(a) || a.id.localeCompare(b.id)).slice(0, LIMITS.resources);
      omitted = discovered - list.length;
      this.warn(`${omitted} lower-priority resources were left out because a project supports at most ${LIMITS.resources}. Public, data-bearing and well-connected resources were kept first.`);
    }
    const ids = new Set(list.map((r) => r.id));
    for (const r of list) {
      r.relationships = r.relationships.filter((x) => ids.has(x.target));
      r.permissions = r.permissions.filter((x) => ids.has(x.target));
      if (Array.isArray(r.properties.securityGroups)) {
        const sgs = (r.properties.securityGroups as string[]).filter((g) => ids.has(g));
        if (sgs.length) r.properties.securityGroups = sgs;
        else delete r.properties.securityGroups;
      }
      const total = r.relationships.length + r.permissions.length;
      if (total > LIMITS.linksPerResource) {
        r.permissions.sort((a, b) => RANK[b.action] - RANK[a.action]);
        const keepPerm = Math.max(0, LIMITS.linksPerResource - r.relationships.length);
        const dropped = total - LIMITS.linksPerResource;
        r.permissions = r.permissions.slice(0, keepPerm);
        r.relationships = r.relationships.slice(0, LIMITS.linksPerResource);
        this.warn(`${r.name} has very broad access; ${dropped} of its links were trimmed to the ${LIMITS.linksPerResource} per-resource limit (highest-impact kept).`);
      }
    }
    return { name, provider: this.provider, resources: list, omitted, discovered };
  }
}

/* ---------- permission classification (shared by every provider) ---------- */

const READ_VERBS = /^(get|list|describe|batchget|head|select|query|scan|read|view|lookup|search|check|download|export|BatchGet)/i;
const WRITE_VERBS = /^(put|delete|create|update|write|invoke|start|stop|modify|attach|detach|set|add|remove|terminate|run|send|publish|restore|copy|upload|reboot|replace|associate|disassociate|authorize|revoke|import|register|deregister|tag|untag|enable|disable|reset|rotate|cancel|execute)/i;
const ADMIN_ACTIONS = new Set(
  [
    "iam:createaccesskey", "iam:attachrolepolicy", "iam:attachuserpolicy", "iam:putrolepolicy", "iam:putuserpolicy",
    "iam:createpolicyversion", "iam:setdefaultpolicyversion", "iam:updateassumerolepolicy", "iam:createloginprofile",
    "iam:updateloginprofile", "s3:putbucketpolicy", "s3:putbucketacl", "s3:putbucketpublicaccessblock",
    "s3:deletebucketpolicy", "secretsmanager:putresourcepolicy", "kms:putkeypolicy", "kms:creategrant", "lambda:updatefunctioncode",
    "lambda:addpermission", "ec2:modifyinstanceattribute",
  ],
);

/** Strongest effect an IAM-style action pattern (`s3:GetObject`, `s3:*`, `*`) can have. */
export function classifyAction(action: string): Action | null {
  const a = action.trim();
  if (a === "*" || a === "*:*") return "admin";
  const [svc, verbRaw = ""] = a.split(":");
  const verb = verbRaw || "*";
  if (verb === "*" || /^\*+$/.test(verb)) return "admin";
  if (ADMIN_ACTIONS.has(`${svc}:${verb}`.toLowerCase())) return "admin";
  if (verb.startsWith("*")) return "write";
  if (READ_VERBS.test(verb)) return "read";
  if (WRITE_VERBS.test(verb)) return "write";
  return "read";
}

export const strongest = (xs: (Action | null)[]): Action | null =>
  xs.reduce<Action | null>((m, x) => (x && (!m || RANK[x] > RANK[m]) ? x : m), null);

/** Converts an IAM-style wildcard (`*`, `?`) into an anchored regex. */
export const wildcard = (pattern: string) =>
  new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`, "i");

/** Tag-driven override: a `cloudtrace:criticality` tag always wins over heuristics. */
export function criticalityFrom(
  tags: Record<string, string>,
  name: string,
  dflt: Criticality,
): Criticality {
  const t = (tags["cloudtrace:criticality"] ?? tags["CloudTrace:Criticality"] ?? "").toLowerCase();
  if (t === "low" || t === "medium" || t === "high" || t === "critical") return t;
  const hint = `${name} ${Object.values(tags).join(" ")} ${tags["data-classification"] ?? ""}`.toLowerCase();
  if (/(restricted|confidential|pii|phi|pci|secret)/.test(hint)) return dflt === "critical" ? "critical" : "high";
  // Production, customer, finance and backup data steps up one level; the tag above is the precise way to override.
  if (/(prod|production|customer|finance|backup)/.test(hint)) return dflt === "low" ? "medium" : dflt === "medium" ? "high" : dflt;
  return dflt;
}

/** Ports worth flagging when a rule opens a whole range to the internet. */
export const SENSITIVE_PORTS = [21, 22, 23, 445, 1433, 2375, 3306, 3389, 5432, 5900, 6379, 9200, 27017];

/** Expands an inclusive port range into the ports the rule engine should see (bounded). */
export function portsOf(from: number | undefined, to: number | undefined): number[] {
  if (from === undefined || to === undefined || from < 0 || to < 0) return [...SENSITIVE_PORTS]; // "all ports"
  if (from === to) return [from];
  const hits = SENSITIVE_PORTS.filter((p) => p >= from && p <= to);
  const ends = new Set([from, to, ...hits]);
  return [...ends].slice(0, 13);
}
