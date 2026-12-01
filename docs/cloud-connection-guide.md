# Connecting CloudTrace to your AWS account

CloudTrace reads the configuration of an AWS account with a read-only IAM role, builds the same attack-path graph it builds from an imported file, and keeps it current with one click. **AWS is the only supported cloud.**

This guide is the complete list of what to set up in AWS, what each permission is for, and what CloudTrace can never do.

---

## Quick start: one AWS account, running CloudTrace on your own computer

1. **An AWS account you may experiment in.** A new free account is ideal. Never use the root user's keys for anything below.
2. **Give the CloudTrace server an AWS identity.** In the AWS console create an IAM user (for example `cloudtrace-server`) that may assume roles (`AdministratorAccess` is fine in a throwaway account) and create an access key for it. Start the backend with the keys in its environment:

   ```bash
   export AWS_ACCESS_KEY_ID=...        # or put them in backend/.env
   export AWS_SECRET_ACCESS_KEY=...
   cd backend && npx prisma migrate deploy && npm run dev
   ```
   The account these keys belong to is the **trusted account** CloudTrace shows you in step 4.
3. **Optional: deploy something to analyse.** An empty account has almost nothing to find. Create a stack from [`infra/aws/sample-practice-stack.yaml`](../infra/aws/sample-practice-stack.yaml): a public Lambda URL whose role can fully control a critical bucket. It is free-tier friendly and holds no data. Delete the stack afterwards.
4. In CloudTrace open a project, then **AWS account → Connect AWS account**. Copy the **external id**.
5. In the AWS console choose **CloudFormation → Create stack** and upload [`infra/aws/cloudtrace-readonly.yaml`](../infra/aws/cloudtrace-readonly.yaml). Enter the external id and the trusted account id, and copy the **RoleArn** output.
6. Back in CloudTrace paste the role ARN, choose the regions where you deployed things, **Test connection**, then **Save and sync**.

No AWS account at all? Use **Import → samples** in any project. Nine ready-made environments need no cloud access.

---

## 1. How it works

```
 your AWS account                                  CloudTrace
 ┌──────────────────────┐   read-only API calls    ┌──────────────────────────────┐
 │ CloudTraceReadOnly   │ ◄─────────────────────── │ AWS collector                │
 │ (IAM role)           │ ───── configuration ───► │   ↓ normalises               │
 └──────────────────────┘                          │ environment → analysis engine│
                                                   │   ↓                          │
                                                   │ graph · attack paths · risk  │
                                                   └──────────────────────────────┘
```

1. You create **one read-only IAM role** (one CloudFormation stack).
2. You give CloudTrace the role ARN and the external id.
3. **Test connection** reads the account exactly as a sync would, stores nothing, and shows what was found and which permissions were missing.
4. **Save**, then **Sync**. CloudTrace replaces the project's environment with what it read and runs a scan.

A project has **one** live connection, because a project analyses one environment. Use another project for another AWS account.

### What CloudTrace reads

Network layout and security-group rules (VPCs, subnets, security groups) · EC2 instances · load balancers and target health · S3 bucket public-access settings, policy status, ACLs, encryption and tags · IAM users, roles, groups and policy documents · Lambda functions, function-URL auth type and resource policies · RDS instance settings · Secrets Manager names and tags · API Gateway APIs.

### What CloudTrace can never do

- Create, change, stop or delete anything.
- Read file contents, database rows, secret values, parameter values or encryption keys. The role carries an explicit **Deny** for these data-plane actions as a second safeguard.
- Invoke your functions or connect to your workloads.

Every permission requested is in the generated files under [`/infra/aws`](../infra/aws), and a test fails if the code ever uses an API that is not in them.

---

## 2. What the CloudTrace server needs

| Requirement | Why |
|---|---|
| `npx prisma migrate deploy` (or `db push`) | Creates the `cloud_connections` table. |
| `CONNECTION_KEY` in `backend/.env` (`openssl rand -base64 32`) | Encrypts stored credentials (AES-256-GCM). **Required in production** only if you use access keys. Role connections store no secret and work without it. |
| AWS credentials *for the server itself* | The server calls `sts:AssumeRole` on your role. Run it with an IAM role (EC2/ECS/EKS), or set `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`. |
| Optional: `CLOUDTRACE_AWS_ACCOUNT_ID` | The AWS account the server runs in. Auto-detected through STS if unset. Shown to users as the *trusted account*. |
| Outbound HTTPS (443) | To `sts`, `ec2`, `elasticloadbalancing`, `s3`, `iam`, `lambda`, `rds`, `secretsmanager` and `apigateway` endpoints in the regions you scan. Nothing inbound is required. |

---

## 3. The read-only role

Create it from [`infra/aws/cloudtrace-readonly.yaml`](../infra/aws/cloudtrace-readonly.yaml), in the AWS console or with the CLI:

```bash
aws cloudformation deploy \
  --stack-name cloudtrace-readonly \
  --template-file infra/aws/cloudtrace-readonly.yaml \
  --capabilities CAPABILITY_NAMED_IAM \
  --parameter-overrides ExternalId=<external-id> TrustedAccountId=<cloudtrace-account-id>
aws cloudformation describe-stacks --stack-name cloudtrace-readonly \
  --query "Stacks[0].Outputs[?OutputKey=='RoleArn'].OutputValue" --output text
```

Creating the role by hand: attach [`cloudtrace-readonly-policy.json`](../infra/aws/cloudtrace-readonly-policy.json) as its permissions and [`cloudtrace-trust-policy.json`](../infra/aws/cloudtrace-trust-policy.json) as its trust policy (replace the account id and external id).

**Why an external id?** It stops another CloudTrace customer from tricking the service into reading your account (the "confused deputy" problem). The role refuses to be assumed without it.

**Permissions granted** (all `Resource: "*"`; the role can do nothing else):

| Action | Used for |
|---|---|
| `ec2:DescribeVpcs`, `DescribeSubnets`, `DescribeSecurityGroups`, `DescribeInstances` | Network layout, firewall rules, instances, public IPs, instance roles |
| `elasticloadbalancing:DescribeLoadBalancers`, `DescribeTargetGroups`, `DescribeTargetHealth` | Which load balancers are internet-facing and what they forward to |
| `s3:ListAllMyBuckets`, `GetBucketPublicAccessBlock`, `GetBucketPolicyStatus`, `GetBucketAcl`, `GetEncryptionConfiguration`, `GetBucketTagging` | Whether each bucket is publicly reachable, encrypted, and how critical it is |
| `iam:GetAccountAuthorizationDetails`, `GetPolicy`, `GetPolicyVersion` | What every role and user may do, and who may assume which role |
| `lambda:ListFunctions`, `GetFunctionUrlConfig`, `GetPolicy` | Public function URLs, function roles, which API can invoke which function |
| `rds:DescribeDBInstances` | Public accessibility, encryption, security groups |
| `secretsmanager:ListSecrets` | That secrets exist (names and tags only) |
| `apigateway:GET` | REST and HTTP APIs that are internet-facing |

**Explicitly denied** on the role: `s3:GetObject`, `secretsmanager:GetSecretValue`, `ssm:GetParameter*`, `kms:Decrypt`, `dynamodb:GetItem/Query/Scan`, `rds-data:ExecuteStatement`, `lambda:InvokeFunction`, `sqs:ReceiveMessage`.

**Checks that can block it:** a Service Control Policy or permission boundary that denies `sts:AssumeRole` or these read actions; a region that is disabled in the account; GovCloud and China partitions (not tested).

**Many accounts?** One project and one connection per account. Roll the stack out to every account with CloudFormation StackSets.

### Alternative: access keys (not recommended)

Use only if CloudTrace's server cannot hold AWS credentials of its own. Create an IAM user, attach the same read-only policy, create an access key, and paste it into CloudTrace. It is stored encrypted and never shown again. Rotate it regularly and prefer the role option.

---

## 4. Using it in CloudTrace

1. **AWS account → Connect AWS account.** The steps include your external id and copy/download buttons for every file.
2. **Test connection.** You see the account CloudTrace resolved to, how many resources were found by type, and any **missing permissions**. Fix those and test again.
3. **Save**, then **Sync now**. If the project already has an imported environment you are asked to confirm replacing it.
4. After each sync the connection shows its status:
   - **Connected**: everything was readable.
   - **Partial**: some reads were denied. The list says exactly which permission is missing; paths that depend on that data may be absent.
   - **Error**: the last sync failed. The previous environment and scans are kept.

Deleting a connection removes the stored credentials. The analysed environment and scan history stay.

### Tell CloudTrace what matters

Criticality drives which attack paths are reported (paths end at high and critical resources). It is inferred from names and tags. Override it precisely with a tag:

```
cloudtrace:criticality = critical | high | medium | low
```

Names or tags containing `prod`, `customer`, `finance` or `backup` raise a resource one level; `restricted`, `confidential`, `pii`, `phi`, `pci` or `secret` raise it to high.

---

## 5. What is and is not analysed

Analysed: network exposure from security-group rules, EC2, Lambda (including public function URLs), API Gateway, load balancers and their targets, S3 public access, RDS, Secrets Manager (names), and IAM users, roles, groups, trust and `AssumeRole` relationships.

Not analysed yet: containers (EKS, ECS), other data stores (DynamoDB, SQS, SNS, KMS keys), CloudFront, and organization-level controls.

**Limits to be aware of**

- IAM **conditions** (source IP, MFA, tags), **permission boundaries** and **Service Control Policies** are not evaluated, so a few paths may be reported that those controls would block. A warning is shown when conditions are present.
- A project holds at most **500 resources** and **100 links per resource**. Larger accounts keep the public, data-bearing and best-connected resources first, and the omitted count is shown.
- S3 account-level Block Public Access is not read; bucket-level settings are.

---

## 6. Security of the connection

- **Least privilege, read-only**, generated from the code and enforced by a test.
- **No standing AWS keys** with the role option; sessions last at most one hour; an external id is required.
- **Credentials at rest** (access keys only): AES-256-GCM, each blob bound to its own connection record. Key from `CONNECTION_KEY`; there is deliberately **no fallback key in production**.
- **Never returned or logged:** the API reports only *whether* a secret exists; audit entries record the connection, name and outcome, never credentials.
- **Every action is in the audit log:** connection created, synced, failed, deleted.
- **To revoke access at any time:** delete the CloudFormation stack (or the role), or deactivate the access key. Then delete the connection in CloudTrace.

---

## 7. Troubleshooting

| Message | Cause | Fix |
|---|---|---|
| *CloudTrace's server has no AWS credentials of its own…* | The server cannot call `sts:AssumeRole`. | Run the server with an IAM role, or set `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY` for it. Or use access keys. |
| *AWS refused to let CloudTrace assume the role…* | Trust policy names a different account, or the external id differs. | Re-create the stack with the external id and trusted account shown in CloudTrace. |
| *AWS rejected the credentials* | Wrong or deactivated access key. | Create a new key and update the connection. |
| Status **Partial** | One or more reads were denied. | Add the permissions listed under *Missing permissions*. |
| *CONNECTION_KEY is not configured…* | Production server without the key, using access keys. | Set `CONNECTION_KEY`, or use the role option. |
| *This project already has a cloud connection* | One connection per project. | Remove it, or create another project. |
| *…left out because a project supports at most 500 resources* | Very large environment. | Scan fewer regions, or split into projects. |

---

## 8. Before you rely on it

The collector is covered by automated tests that run against a simulated AWS account (including denied permissions, very large accounts and malformed policies). It has **not** been run against a live AWS account from this repository's test environment, and AWS APIs differ in small ways. Run your first connection against a **non-production** account, check that the resource counts and exposed resources match what you expect, and use the *Partial* list to confirm every permission is in place.
