import { EnvBuilder, classifyAction, criticalityFrom, portsOf, strongest, wildcard } from "./normalize";
import type { Action, CollectResult } from "./types";

/* ---- The slice of the AWS API the collector reads. Implemented by awsSdk.ts; faked in tests. ---- */
type Tags = { Key?: string; Value?: string }[];
type Doc = unknown; // IAM policy document: object, or URL-encoded JSON string as returned by the IAM API
export interface AwsGateway {
  identity(): Promise<{ account: string; arn: string }>;
  vpcs(region: string): Promise<{ VpcId?: string; Tags?: Tags }[]>;
  subnets(region: string): Promise<{ SubnetId?: string; VpcId?: string; Tags?: Tags }[]>;
  securityGroups(region: string): Promise<{
    GroupId?: string; GroupName?: string; VpcId?: string; Tags?: Tags;
    IpPermissions?: {
      IpProtocol?: string; FromPort?: number; ToPort?: number;
      IpRanges?: { CidrIp?: string }[]; Ipv6Ranges?: { CidrIpv6?: string }[];
      UserIdGroupPairs?: { GroupId?: string; UserId?: string }[];
    }[];
  }[]>;
  instances(region: string): Promise<{
    InstanceId?: string; State?: { Name?: string }; SubnetId?: string; VpcId?: string; PublicIpAddress?: string;
    SecurityGroups?: { GroupId?: string }[]; IamInstanceProfile?: { Arn?: string }; Tags?: Tags;
    MetadataOptions?: { HttpTokens?: string };
  }[]>;
  loadBalancers(region: string): Promise<{
    LoadBalancerArn?: string; LoadBalancerName?: string; Scheme?: string; SecurityGroups?: string[];
    AvailabilityZones?: { SubnetId?: string }[]; Type?: string;
  }[]>;
  targetGroups(region: string): Promise<{ TargetGroupArn?: string; LoadBalancerArns?: string[] }[]>;
  targetHealth(region: string, tgArn: string): Promise<{ Target?: { Id?: string } }[]>;
  buckets(): Promise<{ Name?: string }[]>;
  bucketPosture(name: string): Promise<{
    blockPublicAcls?: boolean; blockPublicPolicy?: boolean; ignorePublicAcls?: boolean; restrictPublicBuckets?: boolean;
    policyIsPublic?: boolean; aclIsPublic?: boolean; encrypted?: boolean; tags?: Tags; denied: string[];
  }>;
  iamDetails(): Promise<{
    users: { UserName?: string; Arn?: string; GroupList?: string[]; UserPolicyList?: { PolicyDocument?: Doc }[]; AttachedManagedPolicies?: { PolicyArn?: string }[]; Tags?: Tags }[];
    groups: { GroupName?: string; GroupPolicyList?: { PolicyDocument?: Doc }[]; AttachedManagedPolicies?: { PolicyArn?: string }[] }[];
    roles: {
      RoleName?: string; Arn?: string; Path?: string; AssumeRolePolicyDocument?: Doc; RolePolicyList?: { PolicyDocument?: Doc }[];
      AttachedManagedPolicies?: { PolicyArn?: string }[]; InstanceProfileList?: { Arn?: string }[]; Tags?: Tags;
    }[];
    policies: { Arn?: string; DefaultVersionId?: string; PolicyVersionList?: { Document?: Doc; VersionId?: string; IsDefaultVersion?: boolean }[] }[];
    /** Attached AWS-managed policies whose documents could not be read. Their permissions are missing from the analysis. */
    unresolvedManaged?: string[];
  }>;
  functions(region: string): Promise<{ FunctionName?: string; FunctionArn?: string; Role?: string; VpcConfig?: { SubnetIds?: string[]; SecurityGroupIds?: string[] } }[]>;
  functionUrlAuth(region: string, name: string): Promise<string | null>;
  functionPolicy(region: string, name: string): Promise<Doc | null>;
  dbInstances(region: string): Promise<{
    DBInstanceIdentifier?: string; DBInstanceArn?: string; PubliclyAccessible?: boolean; StorageEncrypted?: boolean;
    VpcSecurityGroups?: { VpcSecurityGroupId?: string }[]; DBSubnetGroup?: { Subnets?: { SubnetIdentifier?: string }[] };
    Engine?: string; TagList?: Tags;
  }[]>;
  secrets(region: string): Promise<{ ARN?: string; Name?: string; Tags?: Tags }[]>;
  restApis(region: string): Promise<{ id?: string; name?: string; endpointConfiguration?: { types?: string[] } }[]>;
  httpApis(region: string): Promise<{ ApiId?: string; Name?: string; DisableExecuteApiEndpoint?: boolean }[]>;
}

export interface AwsOptions {
  regions: string[];
  /** Cap on per-resource detail calls (bucket probes, function URL/policy lookups) so a huge account stays bounded. */
  detailLimit?: number;
}

const tagMap = (t?: Tags): Record<string, string> => Object.fromEntries((t ?? []).filter((x) => x.Key).map((x) => [x.Key!, x.Value ?? ""]));
const nameOf = (tags: Record<string, string>, fallback: string) => tags.Name || fallback;
const errMsg = (e: unknown) => (e instanceof Error ? `${(e as any).name ?? "Error"}: ${e.message}` : String(e));
const arr = <T>(x: T | T[] | undefined): T[] => (x === undefined ? [] : Array.isArray(x) ? x : [x]);

/** IAM returns policy documents URL-encoded; accept either form and never throw on junk. */
export function parseDoc(d: Doc): { Statement?: any } {
  try {
    if (!d) return {};
    if (typeof d === "string") return JSON.parse(d.startsWith("%7B") || d.startsWith("%7b") ? decodeURIComponent(d) : d);
    return d as any;
  } catch {
    return {};
  }
}

/** Runs `fn` for each item with a small concurrency limit. */
async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) await fn(items[i++]); }));
}

interface Trust { allow: boolean; principals: string[]; conditional: boolean }
/** Who a role's trust policy lets in (AWS principals only; service principals such as ec2 or lambda are not identities). */
const trustOf = (doc: Doc): Trust[] =>
  arr(parseDoc(doc).Statement).map((s: any) => ({
    allow: s.Effect === "Allow",
    principals: s.Principal === "*" ? ["*"] : arr<string>(s.Principal?.AWS),
    conditional: !!s.Condition,
  }));
const accountOf = (principal: string) => /^(\d{12})$/.exec(principal)?.[1] ?? /:iam::(\d{12}):/.exec(principal)?.[1];

interface Stmt { allow: boolean; actions: string[]; resources: string[]; conditional: boolean }
const statements = (doc: Doc): Stmt[] =>
  arr(parseDoc(doc).Statement).map((s: any) => ({
    allow: s.Effect === "Allow",
    actions: s.NotAction ? ["*"] : arr<string>(s.Action),
    resources: s.NotResource ? ["*"] : arr<string>(s.Resource),
    conditional: !!s.Condition,
  }));

/** What an action list can do to one service: `*` covers everything. */
function effectFor(actions: string[], services: string[]): Action | null {
  const hits = actions.filter((a) => a === "*" || services.includes(a.split(":")[0].toLowerCase()));
  return strongest(hits.map(classifyAction));
}

interface Target { arn: string; id: string; services: string[]; kind: "s3" | "secret" | "rds" | "lambda" | "role" }

export async function collectAws(opts: AwsOptions, gw: AwsGateway): Promise<CollectResult> {
  const t0 = Date.now();
  const b = new EnvBuilder("aws");
  const detailLimit = opts.detailLimit ?? 300;
  const safe = async <T>(api: string, fn: () => Promise<T>, fallback: T): Promise<T> => {
    try { return await fn(); } catch (e) { b.gap(api, errMsg(e)); return fallback; }
  };

  const who = await gw.identity(); // fatal if the credentials are wrong: nothing else would work
  const account = who.account;
  const targets: Target[] = [];
  const roleByArn = new Map<string, string>();
  const profileToRole = new Map<string, string>();
  const trusts = new Map<string, Trust[]>(); // role id -> trust statements

  /* ---------------- network ---------------- */
  for (const region of opts.regions) {
    for (const v of await safe("ec2:DescribeVpcs", () => gw.vpcs(region), [])) {
      if (!v.VpcId) continue;
      const t = tagMap(v.Tags);
      b.add({ id: v.VpcId, type: "network", subtype: "vpc", name: nameOf(t, v.VpcId), properties: { region } });
    }
    for (const s of await safe("ec2:DescribeSubnets", () => gw.subnets(region), [])) {
      if (!s.SubnetId) continue;
      const t = tagMap(s.Tags);
      b.add({ id: s.SubnetId, type: "network", subtype: "subnet", name: nameOf(t, s.SubnetId), properties: { region } });
      if (s.VpcId) b.link(s.SubnetId, "runs_on", s.VpcId);
    }
    for (const g of await safe("ec2:DescribeSecurityGroups", () => gw.securityGroups(region), [])) {
      if (!g.GroupId) continue;
      const seen = new Set<string>();
      const ingress: { port: number; source: string }[] = [];
      for (const p of g.IpPermissions ?? []) {
        const open = (p.IpRanges ?? []).some((r) => r.CidrIp === "0.0.0.0/0") || (p.Ipv6Ranges ?? []).some((r) => r.CidrIpv6 === "::/0");
        const ports = p.IpProtocol === "-1" ? portsOf(undefined, undefined) : portsOf(p.FromPort, p.ToPort);
        const sources = [
          ...(open ? ["internet"] : []),
          ...(p.UserIdGroupPairs ?? []).filter((x) => x.GroupId && (!x.UserId || x.UserId === account)).map((x) => x.GroupId!),
        ];
        for (const source of sources)
          for (const port of ports) {
            const k = `${port}|${source}`;
            if (!seen.has(k) && ingress.length < 60) { seen.add(k); ingress.push({ port, source }); }
          }
      }
      b.add({ id: g.GroupId, type: "network", subtype: "security_group", name: g.GroupName || g.GroupId, properties: { ingress, region } });
    }
  }

  /* ---------------- identity (global) ---------------- */
  const iam = await safe("iam:GetAccountAuthorizationDetails", () => gw.iamDetails(), { users: [], groups: [], roles: [], policies: [] });
  if (iam.unresolvedManaged?.length) {
    b.gap("iam:GetPolicyVersion", `${iam.unresolvedManaged.length} attached AWS-managed polic${iam.unresolvedManaged.length === 1 ? "y" : "ies"} could not be read`);
    b.warn(`Permissions granted by ${iam.unresolvedManaged.length} AWS-managed polic${iam.unresolvedManaged.length === 1 ? "y" : "ies"} (for example ${iam.unresolvedManaged[0].split("/").pop()}) are not reflected, so some attack paths may be missing.`);
  }
  const managed = new Map<string, Doc>();
  for (const p of iam.policies) {
    const v = p.PolicyVersionList?.find((x) => x.IsDefaultVersion) ?? p.PolicyVersionList?.find((x) => x.VersionId === p.DefaultVersionId);
    if (p.Arn && v?.Document) managed.set(p.Arn, v.Document);
  }
  const attachedDocs = (arns?: { PolicyArn?: string }[]) => (arns ?? []).map((a) => (a.PolicyArn ? managed.get(a.PolicyArn) : undefined)).filter(Boolean) as Doc[];
  const groupDocs = new Map<string, Doc[]>(
    iam.groups.map((g) => [g.GroupName ?? "", [...(g.GroupPolicyList ?? []).map((p) => p.PolicyDocument), ...attachedDocs(g.AttachedManagedPolicies)] as Doc[]]),
  );
  const principals: { id: string; arn: string; docs: Doc[] }[] = [];
  for (const r of iam.roles) {
    if (!r.RoleName || !r.Arn || (r.Path ?? "").startsWith("/aws-service-role/")) continue; // service-linked roles are AWS-managed noise
    const t = tagMap(r.Tags);
    const id = `iam:role:${r.RoleName}`;
    b.add({ id, type: "identity", subtype: "iam_role", name: r.RoleName, criticality: criticalityFrom(t, r.RoleName, "medium"), properties: { arn: r.Arn } });
    targets.push({ arn: r.Arn, id, services: ["iam", "sts"], kind: "role" });
    roleByArn.set(r.Arn, id);
    trusts.set(id, trustOf(r.AssumeRolePolicyDocument));
    for (const ip of r.InstanceProfileList ?? []) if (ip.Arn) profileToRole.set(ip.Arn, id);
    principals.push({ id, arn: r.Arn, docs: [...(r.RolePolicyList ?? []).map((p) => p.PolicyDocument), ...attachedDocs(r.AttachedManagedPolicies)] as Doc[] });
  }
  for (const u of iam.users) {
    if (!u.UserName || !u.Arn) continue;
    const t = tagMap(u.Tags);
    const id = `iam:user:${u.UserName}`;
    b.add({ id, type: "identity", subtype: "iam_user", name: u.UserName, criticality: criticalityFrom(t, u.UserName, "medium"), properties: { arn: u.Arn } });
    principals.push({
      id, arn: u.Arn,
      docs: [
        ...(u.UserPolicyList ?? []).map((p) => p.PolicyDocument),
        ...attachedDocs(u.AttachedManagedPolicies),
        ...(u.GroupList ?? []).flatMap((g) => groupDocs.get(g) ?? []),
      ] as Doc[],
    });
  }

  /* ---------------- compute, data, APIs (per region) ---------------- */
  const apiIdToResource = new Map<string, string>();
  const pendingTargets: { lb: string; target: string }[] = [];
  const fnArnToId = new Map<string, string>();
  const fnDetail: { id: string; region: string; name: string }[] = [];
  for (const region of opts.regions) {
    for (const i of await safe("ec2:DescribeInstances", () => gw.instances(region), [])) {
      if (!i.InstanceId || ["terminated", "shutting-down"].includes(i.State?.Name ?? "")) continue;
      const t = tagMap(i.Tags);
      const pub = !!i.PublicIpAddress;
      b.add({
        id: i.InstanceId, type: "compute", subtype: "ec2", name: nameOf(t, i.InstanceId), public: pub,
        criticality: criticalityFrom(t, nameOf(t, ""), "medium"),
        properties: { securityGroups: (i.SecurityGroups ?? []).map((s) => s.GroupId).filter(Boolean), region, state: i.State?.Name, imdsv2Required: i.MetadataOptions?.HttpTokens === "required" },
      });
      if (i.SubnetId) b.link(i.InstanceId, "runs_on", i.SubnetId);
      const role = i.IamInstanceProfile?.Arn ? profileToRole.get(i.IamInstanceProfile.Arn) : undefined;
      if (role) b.link(i.InstanceId, "uses", role);
    }

    const lbs = await safe("elasticloadbalancing:DescribeLoadBalancers", () => gw.loadBalancers(region), []);
    const lbByArn = new Map<string, string>();
    for (const l of lbs) {
      if (!l.LoadBalancerArn) continue;
      const id = `lb:${region}:${l.LoadBalancerName ?? l.LoadBalancerArn}`;
      b.add({ id, type: "api", subtype: "load_balancer", name: l.LoadBalancerName ?? id, public: l.Scheme === "internet-facing", criticality: "medium", properties: { securityGroups: l.SecurityGroups ?? [], region, kind: l.Type } });
      lbByArn.set(l.LoadBalancerArn, id);
      const sn = l.AvailabilityZones?.find((z) => z.SubnetId)?.SubnetId;
      if (sn) b.link(id, "runs_on", sn);
    }
    if (lbByArn.size) {
      const tgs = (await safe("elasticloadbalancing:DescribeTargetGroups", () => gw.targetGroups(region), [])).slice(0, 100);
      await pool(tgs, 6, async (tg) => {
        if (!tg.TargetGroupArn) return;
        const health = await safe("elasticloadbalancing:DescribeTargetHealth", () => gw.targetHealth(region, tg.TargetGroupArn!), []);
        for (const h of health) {
          const tid = h.Target?.Id;
          if (!tid) continue;
          for (const lbArn of tg.LoadBalancerArns ?? []) {
            const lb = lbByArn.get(lbArn);
            if (lb) pendingTargets.push({ lb, target: tid });
          }
        }
      });
    }

    for (const f of await safe("lambda:ListFunctions", () => gw.functions(region), [])) {
      if (!f.FunctionName || !f.FunctionArn) continue;
      const id = `lambda:${region}:${f.FunctionName}`;
      b.add({ id, type: "compute", subtype: "lambda", name: f.FunctionName, criticality: "medium", properties: { region, vpcSecurityGroups: f.VpcConfig?.SecurityGroupIds ?? [] } });
      fnArnToId.set(f.FunctionArn, id);
      fnDetail.push({ id, region, name: f.FunctionName });
      const role = f.Role ? roleByArn.get(f.Role) : undefined;
      if (role) b.link(id, "uses", role);
      const sn = f.VpcConfig?.SubnetIds?.[0];
      if (sn) b.link(id, "runs_on", sn);
    }

    for (const d of await safe("rds:DescribeDBInstances", () => gw.dbInstances(region), [])) {
      if (!d.DBInstanceIdentifier) continue;
      const t = tagMap(d.TagList);
      const id = `rds:${region}:${d.DBInstanceIdentifier}`;
      b.add({
        id, type: "database", subtype: "rds", name: d.DBInstanceIdentifier, public: !!d.PubliclyAccessible,
        criticality: criticalityFrom(t, d.DBInstanceIdentifier, "high"),
        properties: { securityGroups: (d.VpcSecurityGroups ?? []).map((s) => s.VpcSecurityGroupId).filter(Boolean), engine: d.Engine, encrypted: d.StorageEncrypted, region },
      });
      if (d.DBInstanceArn) targets.push({ arn: d.DBInstanceArn, id, services: ["rds", "rds-db"], kind: "rds" });
      const sn = d.DBSubnetGroup?.Subnets?.find((s) => s.SubnetIdentifier)?.SubnetIdentifier;
      if (sn) b.link(id, "runs_on", sn);
    }

    for (const s of await safe("secretsmanager:ListSecrets", () => gw.secrets(region), [])) {
      if (!s.ARN || !s.Name) continue;
      const id = `secret:${region}:${s.Name}`;
      b.add({ id, type: "secret", subtype: "secrets_manager", name: s.Name, criticality: criticalityFrom(tagMap(s.Tags), s.Name, "high"), properties: { region } });
      targets.push({ arn: s.ARN, id, services: ["secretsmanager"], kind: "secret" });
    }

    for (const a of await safe("apigateway:GET", () => gw.restApis(region), [])) {
      if (!a.id) continue;
      const id = `api:${region}:${a.id}`;
      b.add({ id, type: "api", subtype: "api_gateway", name: a.name ?? a.id, public: !(a.endpointConfiguration?.types ?? []).every((x) => x === "PRIVATE"), criticality: "medium", properties: { region, flavor: "rest" } });
      apiIdToResource.set(a.id, id);
    }
    for (const a of await safe("apigateway:GET", () => gw.httpApis(region), [])) {
      if (!a.ApiId) continue;
      const id = `api:${region}:${a.ApiId}`;
      b.add({ id, type: "api", subtype: "api_gateway", name: a.Name ?? a.ApiId, public: !a.DisableExecuteApiEndpoint, criticality: "medium", properties: { region, flavor: "http" } });
      apiIdToResource.set(a.ApiId, id);
    }
  }

  // Target groups may point at functions that are listed later, so links are resolved once everything is indexed.
  for (const { lb, target } of pendingTargets) b.link(lb, "connects_to", fnArnToId.get(target) ?? target);

  // Lambda detail: public function URLs, and which API Gateway APIs may invoke each function.
  await pool(fnDetail.slice(0, detailLimit), 8, async (f) => {
    const auth = await safe("lambda:GetFunctionUrlConfig", () => gw.functionUrlAuth(f.region, f.name), null);
    if (auth === "NONE") { const r = b.get(f.id)!; r.public = true; r.properties.functionUrl = "public (no auth)"; }
    const pol = await safe("lambda:GetPolicy", () => gw.functionPolicy(f.region, f.name), null);
    for (const s of arr<any>(parseDoc(pol).Statement)) {
      const svc = arr<string>(s?.Principal?.Service);
      if (s.Effect !== "Allow" || !svc.includes("apigateway.amazonaws.com")) continue;
      const src = JSON.stringify(s.Condition ?? {});
      const m = /execute-api:[^:]*:[^:]*:([a-z0-9]+)\//i.exec(src);
      const api = m && apiIdToResource.get(m[1]);
      if (api) b.link(api, "connects_to", f.id);
    }
  });
  if (fnDetail.length > detailLimit) b.warn(`Function details were read for the first ${detailLimit} of ${fnDetail.length} Lambda functions.`);

  /* ---------------- S3 (global) ---------------- */
  const buckets = (await safe("s3:ListAllMyBuckets", () => gw.buckets(), [])).filter((x) => x.Name);
  await pool(buckets.slice(0, detailLimit), 8, async (bk) => {
    const p = await gw.bucketPosture(bk.Name!).catch((e) => { b.gap("s3:GetBucketPublicAccessBlock", errMsg(e)); return null; });
    if (!p) return;
    p.denied.forEach((a) => b.gap(a, "AccessDenied"));
    const blocked = !!(p.blockPublicAcls && p.blockPublicPolicy && p.ignorePublicAcls && p.restrictPublicBuckets);
    const exposed = !blocked && (p.policyIsPublic === true || p.aclIsPublic === true);
    const t = tagMap(p.tags);
    const id = `s3:${bk.Name}`;
    b.add({
      id, type: "storage", subtype: "s3", name: bk.Name!, public: exposed, criticality: criticalityFrom(t, bk.Name!, "medium"),
      properties: { encrypted: p.encrypted, publicAccessBlock: blocked ? "all four enabled" : "not fully enabled", policyIsPublic: p.policyIsPublic, aclIsPublic: p.aclIsPublic },
    });
    targets.push({ arn: `arn:aws:s3:::${bk.Name}`, id, services: ["s3"], kind: "s3" });
  });
  if (buckets.length > detailLimit) b.warn(`Posture was read for the first ${detailLimit} of ${buckets.length} S3 buckets.`);

  /* ---------------- permissions and trust (needs every target indexed first) ---------------- */
  const covers = (patterns: string[], arn: string, kind: Target["kind"]) =>
    patterns.some((p) => p === "*" || wildcard(p).test(arn) || (kind === "s3" && wildcard(p).test(`${arn}/x`)));
  let conditionalSeen = false;
  /** A role can be assumed by `arn` if its trust policy names that principal, the account root (identity policy then decides), or anyone. */
  const trustAllows = (role: string, arn: string) =>
    (trusts.get(role) ?? []).some(
      (s) => s.allow && s.principals.some((p) => p === "*" || p === arn || accountOf(p) === account),
    );

  for (const pr of principals) {
    const stmts = pr.docs.flatMap(statements);
    const allows = stmts.filter((s) => s.allow);
    const denies = stmts.filter((s) => !s.allow && !s.conditional);
    if (allows.some((s) => s.conditional)) conditionalSeen = true;
    if (allows.some((s) => s.actions.includes("*") && s.resources.includes("*"))) { const r = b.get(pr.id)!; r.criticality = "critical"; r.properties.fullAdmin = true; }
    for (const t of targets) {
      for (const s of allows) {
        const eff = effectFor(s.actions, t.services);
        if (!eff || !covers(s.resources, t.arn, t.kind)) continue;
        if (t.kind === "role") {
          // Roles are reached by assuming them; only IAM write powers (not PassRole alone) let you rewrite them.
          if (eff !== "admin" || t.id === pr.id) continue;
        }
        const denied = denies.some((d) => {
          const de = effectFor(d.actions, t.services);
          return de && ["read", "write", "admin"].indexOf(de) >= ["read", "write", "admin"].indexOf(eff) && covers(d.resources, t.arn, t.kind);
        });
        if (!denied) b.grant(pr.id, eff, t.id);
      }
      // sts:AssumeRole -> `assumes`, but only if the role's trust policy also lets this principal in.
      if (t.kind === "role" && t.id !== pr.id) {
        const mayAssume = allows.some((s) => effectFor(s.actions.filter((a) => a === "*" || /^sts:(assumerole|\*)$/i.test(a)), ["sts"]) && covers(s.resources, t.arn, "role"));
        if (mayAssume && trustAllows(t.id, pr.arn)) b.link(pr.id, "assumes", t.id);
      }
    }
  }
  if (conditionalSeen) b.warn("Some IAM statements have conditions (for example source IP or MFA). Conditions are not evaluated, so a few paths may be reported that the condition would block.");

  // Trust-policy exposure. A role anyone can assume is modelled as reachable from the internet, so the engine
  // follows it to whatever the role can touch. Cross-account trust is recorded as context, not as an edge.
  for (const [id, st] of trusts) {
    const r = b.get(id)!;
    const open = st.filter((s) => s.allow && s.principals.includes("*"));
    if (open.some((s) => !s.conditional)) {
      r.public = true;
      r.properties.trustPolicy = "any AWS principal can assume this role";
      if (r.criticality === "low" || r.criticality === "medium") r.criticality = "high";
    } else if (open.length) r.properties.trustPolicy = "open to any principal, restricted by a condition";
    const external = [...new Set(st.filter((s) => s.allow).flatMap((s) => s.principals.map(accountOf)).filter((a): a is string => !!a && a !== account))];
    if (external.length) r.properties.trustedExternalAccounts = external;
  }

  const built = b.build(`AWS ${account} (${opts.regions.join(", ")})`);
  const byType: Record<string, number> = {};
  built.resources.forEach((r) => (byType[r.type] = (byType[r.type] ?? 0) + 1));
  return {
    environment: { name: built.name, provider: "aws", resources: built.resources },
    warnings: b.warnings,
    gaps: b.gaps,
    stats: { discovered: built.discovered, included: built.resources.length, omitted: built.omitted, byType, scope: `${account} · ${opts.regions.join(", ")}`, durationMs: Date.now() - t0 },
    identity: who.arn,
  };
}
