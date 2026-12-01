import { STSClient, GetCallerIdentityCommand } from "@aws-sdk/client-sts";
import { EC2Client, paginateDescribeInstances, paginateDescribeSecurityGroups, paginateDescribeSubnets, paginateDescribeVpcs } from "@aws-sdk/client-ec2";
import { ElasticLoadBalancingV2Client, paginateDescribeLoadBalancers, paginateDescribeTargetGroups, DescribeTargetHealthCommand } from "@aws-sdk/client-elastic-load-balancing-v2";
import { S3Client, ListBucketsCommand, GetPublicAccessBlockCommand, GetBucketPolicyStatusCommand, GetBucketAclCommand, GetBucketEncryptionCommand, GetBucketTaggingCommand } from "@aws-sdk/client-s3";
import { IAMClient, paginateGetAccountAuthorizationDetails, GetPolicyCommand, GetPolicyVersionCommand } from "@aws-sdk/client-iam";
import { LambdaClient, paginateListFunctions, GetFunctionUrlConfigCommand, GetPolicyCommand as GetLambdaPolicyCommand } from "@aws-sdk/client-lambda";
import { RDSClient, paginateDescribeDBInstances } from "@aws-sdk/client-rds";
import { SecretsManagerClient, paginateListSecrets } from "@aws-sdk/client-secrets-manager";
import { APIGatewayClient, paginateGetRestApis } from "@aws-sdk/client-api-gateway";
import { ApiGatewayV2Client, GetApisCommand } from "@aws-sdk/client-apigatewayv2";
import { fromTemporaryCredentials } from "@aws-sdk/credential-providers";
import type { AwsGateway } from "./aws";

export type AwsAuth =
  | { kind: "role"; roleArn: string; externalId: string }
  | { kind: "keys"; accessKeyId: string; secretAccessKey: string; sessionToken?: string };

const NOT_FOUND = new Set([
  "NoSuchPublicAccessBlockConfiguration", "NoSuchBucketPolicy", "ServerSideEncryptionConfigurationNotFoundError",
  "NoSuchTagSet", "ResourceNotFoundException", "NoSuchBucket",
]);
const denied = (e: any) => /AccessDenied|UnauthorizedOperation|AuthFailure|Forbidden/i.test(`${e?.name} ${e?.Code}`);
/** Treats "this setting is simply not configured" as a normal answer, but lets real failures through. */
async function orNull<T>(p: Promise<T>): Promise<T | null> {
  try { return await p; } catch (e: any) { if (NOT_FOUND.has(e?.name)) return null; throw e; }
}
async function all<T>(pages: AsyncIterable<any>, pick: (page: any) => T[] | undefined): Promise<T[]> {
  const out: T[] = [];
  for await (const p of pages) out.push(...(pick(p) ?? []));
  return out;
}

/** Real AWS implementation. Every call here is a read; the matching IAM actions are listed in awsPermissions.ts. */
export function awsSdkGateway(auth: AwsAuth): AwsGateway {
  const credentials =
    auth.kind === "role"
      ? fromTemporaryCredentials({
          params: { RoleArn: auth.roleArn, RoleSessionName: "CloudTraceScan", ExternalId: auth.externalId, DurationSeconds: 3600 },
          clientConfig: { region: "us-east-1" },
        })
      : { accessKeyId: auth.accessKeyId, secretAccessKey: auth.secretAccessKey, sessionToken: auth.sessionToken };
  const cfg = (region: string) => ({ region, credentials, maxAttempts: 5 });
  const cache = new Map<string, any>();
  const client = <C>(Ctor: new (c: any) => C, region: string): C => {
    const k = `${Ctor.name}:${region}`;
    if (!cache.has(k)) cache.set(k, new Ctor(cfg(region)));
    return cache.get(k);
  };
  const GLOBAL = "us-east-1";

  return {
    async identity() {
      const r = await client(STSClient, GLOBAL).send(new GetCallerIdentityCommand({}));
      return { account: r.Account ?? "unknown", arn: r.Arn ?? "unknown" };
    },
    vpcs: (region) => all(paginateDescribeVpcs({ client: client(EC2Client, region) }, {}), (p) => p.Vpcs),
    subnets: (region) => all(paginateDescribeSubnets({ client: client(EC2Client, region) }, {}), (p) => p.Subnets),
    securityGroups: (region) => all(paginateDescribeSecurityGroups({ client: client(EC2Client, region) }, {}), (p) => p.SecurityGroups),
    instances: (region) =>
      all(paginateDescribeInstances({ client: client(EC2Client, region) }, {}), (p) => (p.Reservations ?? []).flatMap((r: any) => r.Instances ?? [])),
    loadBalancers: (region) => all(paginateDescribeLoadBalancers({ client: client(ElasticLoadBalancingV2Client, region) }, {}), (p) => p.LoadBalancers),
    targetGroups: (region) => all(paginateDescribeTargetGroups({ client: client(ElasticLoadBalancingV2Client, region) }, {}), (p) => p.TargetGroups),
    async targetHealth(region, arn) {
      const r = await client(ElasticLoadBalancingV2Client, region).send(new DescribeTargetHealthCommand({ TargetGroupArn: arn }));
      return r.TargetHealthDescriptions ?? [];
    },
    async buckets() {
      const r = await client(S3Client, GLOBAL).send(new ListBucketsCommand({}));
      return r.Buckets ?? [];
    },
    async bucketPosture(name) {
      const s3 = new S3Client({ ...cfg(GLOBAL), followRegionRedirects: true });
      const deniedApis: string[] = [];
      const probe = async <T>(api: string, p: () => Promise<T>): Promise<T | null> => {
        try { return await orNull(p()); } catch (e) { if (denied(e)) { deniedApis.push(api); return null; } throw e; }
      };
      const [pab, pol, acl, enc, tag] = await Promise.all([
        probe("s3:GetBucketPublicAccessBlock", () => s3.send(new GetPublicAccessBlockCommand({ Bucket: name }))),
        probe("s3:GetBucketPolicyStatus", () => s3.send(new GetBucketPolicyStatusCommand({ Bucket: name }))),
        probe("s3:GetBucketAcl", () => s3.send(new GetBucketAclCommand({ Bucket: name }))),
        probe("s3:GetEncryptionConfiguration", () => s3.send(new GetBucketEncryptionCommand({ Bucket: name }))),
        probe("s3:GetBucketTagging", () => s3.send(new GetBucketTaggingCommand({ Bucket: name }))),
      ]);
      const c = pab?.PublicAccessBlockConfiguration;
      return {
        blockPublicAcls: c?.BlockPublicAcls, blockPublicPolicy: c?.BlockPublicPolicy,
        ignorePublicAcls: c?.IgnorePublicAcls, restrictPublicBuckets: c?.RestrictPublicBuckets,
        policyIsPublic: pol?.PolicyStatus?.IsPublic,
        aclIsPublic: acl ? (acl.Grants ?? []).some((g) => /AllUsers|AuthenticatedUsers/.test(g.Grantee?.URI ?? "")) : undefined,
        encrypted: enc ? !!enc.ServerSideEncryptionConfiguration : undefined,
        tags: tag?.TagSet, denied: deniedApis,
      };
    },
    async iamDetails() {
      const iam = client(IAMClient, GLOBAL);
      const out = { users: [] as any[], groups: [] as any[], roles: [] as any[], policies: [] as any[], unresolvedManaged: [] as string[] };
      for await (const p of paginateGetAccountAuthorizationDetails(
        { client: iam },
        { Filter: ["User", "Role", "Group", "LocalManagedPolicy"] },
      )) {
        out.users.push(...(p.UserDetailList ?? []));
        out.groups.push(...(p.GroupDetailList ?? []));
        out.roles.push(...(p.RoleDetailList ?? []));
        out.policies.push(...(p.Policies ?? []));
      }
      // AWS-managed policies (AdministratorAccess, ...) are not in the listing above; fetch only the ones actually attached.
      const have = new Set(out.policies.map((p) => p.Arn));
      const need = new Set<string>();
      for (const x of [...out.users, ...out.groups, ...out.roles])
        for (const a of x.AttachedManagedPolicies ?? []) if (a.PolicyArn && !have.has(a.PolicyArn)) need.add(a.PolicyArn);
      for (const arn of [...need].slice(0, 150)) {
        try {
          const pol = await iam.send(new GetPolicyCommand({ PolicyArn: arn }));
          const ver = await iam.send(new GetPolicyVersionCommand({ PolicyArn: arn, VersionId: pol.Policy?.DefaultVersionId }));
          out.policies.push({ Arn: arn, DefaultVersionId: pol.Policy?.DefaultVersionId, PolicyVersionList: [{ Document: ver.PolicyVersion?.Document, VersionId: ver.PolicyVersion?.VersionId, IsDefaultVersion: true }] });
        } catch {
          out.unresolvedManaged.push(arn);
        }
      }
      return out;
    },
    functions: (region) => all(paginateListFunctions({ client: client(LambdaClient, region) }, {}), (p) => p.Functions),
    async functionUrlAuth(region, name) {
      const r = await orNull(client(LambdaClient, region).send(new GetFunctionUrlConfigCommand({ FunctionName: name })));
      return r?.AuthType ?? null;
    },
    async functionPolicy(region, name) {
      const r = await orNull(client(LambdaClient, region).send(new GetLambdaPolicyCommand({ FunctionName: name })));
      return r?.Policy ?? null;
    },
    dbInstances: (region) => all(paginateDescribeDBInstances({ client: client(RDSClient, region) }, {}), (p) => p.DBInstances),
    secrets: (region) => all(paginateListSecrets({ client: client(SecretsManagerClient, region) }, {}), (p) => p.SecretList),
    restApis: (region) => all(paginateGetRestApis({ client: client(APIGatewayClient, region) }, {}), (p) => p.items),
    async httpApis(region) {
      const c = client(ApiGatewayV2Client, region);
      const out: any[] = [];
      let token: string | undefined;
      do {
        const r: any = await c.send(new GetApisCommand({ NextToken: token }));
        out.push(...(r.Items ?? []));
        token = r.NextToken;
      } while (token && out.length < 2000);
      return out;
    },
  };
}
