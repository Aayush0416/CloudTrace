import { awsCloudFormation, awsPolicyDocument, AWS_READ_ACTIONS } from "./awsPermissions";
import type { Provider } from "./types";

export interface Artifact { label: string; filename: string; language: "json" | "yaml" | "bash"; content: string }
export interface SetupGuide {
  provider: Provider;
  title: string;
  summary: string;
  /** What you must do in your AWS account, in order. */
  steps: string[];
  /** Exactly what CloudTrace is allowed to read. */
  reads: string[];
  /** What it can never do. */
  never: string[];
  artifacts: Artifact[];
}

const NEVER = ["Change, create, stop or delete anything", "Read file contents, database rows, secret values or encryption keys", "Invoke your functions or open a network connection to your workloads"];

export function setupGuide(_provider: Provider = "aws", p: { trustedAccountId?: string | null; externalId?: string } = {}): SetupGuide {
  const ext = p.externalId ?? "<EXTERNAL_ID_SHOWN_IN_CLOUDTRACE>";
  const acct = p.trustedAccountId ?? "<CLOUDTRACE_ACCOUNT_ID>";
  return {
    provider: "aws",
    title: "Amazon Web Services",
    summary: "Create one read-only IAM role in the AWS account you want to analyse. CloudTrace assumes it with STS, using an external id, for about an hour at a time. No access keys are stored.",
    steps: [
      'Sign in to the AWS account to analyse (the "target" account) with permission to create IAM roles.',
      `Create the stack from the CloudFormation template below (CloudFormation → Create stack → upload template). Enter the external id shown in CloudTrace and the trusted account id ${acct}. Tick the box acknowledging that CloudFormation may create IAM resources with custom names.`,
      "When the stack finishes, copy the RoleArn output.",
      "In CloudTrace choose the regions to scan, paste the role ARN and the external id, then press Test connection.",
      p.trustedAccountId
        ? "CloudTrace's server already has AWS credentials, so nothing else is needed."
        : "CloudTrace's server needs AWS credentials of its own that may call sts:AssumeRole on this role (an IAM role on the host, or AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY in its environment). If that is not possible, use the access-key option instead.",
    ],
    reads: ["Network layout and security-group rules (EC2/VPC)", "Instances, load balancers and target health", "S3 bucket public-access settings, policy status, ACLs, encryption and tags (never objects)", "IAM users, roles, groups and policy documents (never access keys or passwords)", "Lambda functions, URL settings and resource policies", "RDS instance settings", "Secrets Manager secret names and tags (never values)", "API Gateway API definitions"],
    never: NEVER,
    artifacts: [
      { label: "CloudFormation template (recommended)", filename: "cloudtrace-readonly.yaml", language: "yaml", content: awsCloudFormation(acct) },
      { label: "IAM policy (if you create the role yourself)", filename: "cloudtrace-readonly-policy.json", language: "json", content: JSON.stringify(awsPolicyDocument(), null, 2) },
      {
        label: "Trust policy (if you create the role yourself)",
        filename: "cloudtrace-trust-policy.json",
        language: "json",
        content: JSON.stringify({ Version: "2012-10-17", Statement: [{ Effect: "Allow", Principal: { AWS: `arn:aws:iam::${acct}:root` }, Action: "sts:AssumeRole", Condition: { StringEquals: { "sts:ExternalId": ext } } }] }, null, 2),
      },
    ],
  };
}

export const requiredPermissions = { aws: [...AWS_READ_ACTIONS] };
