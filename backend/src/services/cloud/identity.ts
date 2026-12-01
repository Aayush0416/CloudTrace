import { STSClient, GetCallerIdentityCommand } from "@aws-sdk/client-sts";

let memo: { at: number; v: string | null } | null = null;

/**
 * The AWS account CloudTrace's own server runs as (what a customer's role must trust).
 * CLOUDTRACE_AWS_ACCOUNT_ID wins; otherwise ask STS once with the default credential chain and cache the answer.
 * Returns null when the server has no AWS identity, which the setup guide then explains.
 */
export async function awsSdkGatewayIdentity(): Promise<string | null> {
  const fromEnv = process.env.CLOUDTRACE_AWS_ACCOUNT_ID;
  if (fromEnv && /^\d{12}$/.test(fromEnv)) return fromEnv;
  if (process.env.NODE_ENV === "test") return null;
  if (memo && Date.now() - memo.at < 10 * 60_000) return memo.v;
  try {
    const sts = new STSClient({ region: "us-east-1", maxAttempts: 1, requestHandler: { requestTimeout: 3000, connectionTimeout: 2000 } as any });
    const r = await sts.send(new GetCallerIdentityCommand({}));
    memo = { at: Date.now(), v: r.Account ?? null };
  } catch {
    memo = { at: Date.now(), v: null };
  }
  return memo.v;
}
