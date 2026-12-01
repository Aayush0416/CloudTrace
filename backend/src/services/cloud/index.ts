import { collectAws } from "./aws";
import { awsSdkGateway } from "./awsSdk";
import type { AwsGateway } from "./aws";
import type { CollectResult, Provider } from "./types";
import type { ConnectionInput } from "./schemas";

export * from "./types";
export { connectionInput, PROVIDERS } from "./schemas";
export type { ConnectionInput } from "./schemas";
export { setupGuide, requiredPermissions } from "./setup";
export { encryptSecret, decryptSecret, KeyMissingError } from "./crypto";

export interface Deps {
  awsGateway?: AwsGateway;
}

/** Splits a validated connection into what is stored in the clear (identifiers) and what must be encrypted. */
export function splitConnection(input: ConnectionInput): { config: Record<string, unknown>; secret: Record<string, unknown> | null } {
  return { config: input.config, secret: input.config.authType === "keys" ? (input.secret as Record<string, unknown>) : null };
}

export class CloudError extends Error {}

/** Reads the AWS account read-only and returns an environment for the analysis engine. */
export async function collect(_provider: Provider, config: any, secret: any, deps: Deps = {}): Promise<CollectResult> {
  try {
    const gw = deps.awsGateway ?? awsSdkGateway(config.authType === "role" ? { kind: "role", roleArn: config.roleArn, externalId: config.externalId } : { kind: "keys", ...secret });
    return await collectAws({ regions: config.regions }, gw);
  } catch (e) {
    throw new CloudError(friendly(e));
  }
}

/** Turns SDK failures into something a person can act on, without echoing anything sensitive. */
export function friendly(e: unknown): string {
  const raw = e instanceof Error ? `${(e as any).name ?? ""} ${e.message}` : String(e);
  if (/Could not load credentials|CredentialsProviderError|Missing credentials/i.test(raw))
    return "CloudTrace's server has no AWS credentials of its own to assume your role with. Run it with an IAM role, or set AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY for the server, or use the access-key option.";
  if (/AccessDenied.*AssumeRole|not authorized to perform: sts:AssumeRole|is not authorized to assume/i.test(raw))
    return "AWS refused to let CloudTrace assume the role. Check that the role's trust policy names CloudTrace's account and that the external id matches exactly.";
  if (/InvalidClientTokenId|SignatureDoesNotMatch|UnrecognizedClient/i.test(raw)) return "AWS rejected the credentials. Check the access key id and secret.";
  if (/ExpiredToken/i.test(raw)) return "The AWS session token has expired. Provide a fresh one or use a role connection.";
  return raw.replace(/\s+/g, " ").trim().slice(0, 300);
}
