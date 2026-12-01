/** Friendly AWS service names for the resource subtypes the collector emits. Shared by the landing page and the dashboard. */
export const SERVICE_LABEL: Record<string, string> = {
  ec2: "EC2 instances",
  lambda: "Lambda functions",
  s3: "S3 buckets",
  rds: "RDS databases",
  iam_role: "IAM roles",
  iam_user: "IAM users",
  load_balancer: "Load balancers",
  api_gateway: "API Gateway",
  secrets_manager: "Secrets Manager",
  kms: "KMS keys",
  vpc: "VPCs",
  subnet: "Subnets",
  security_group: "Security groups",
};
export const serviceLabel = (subtype: string) => SERVICE_LABEL[subtype] ?? subtype.replace(/_/g, " ");
/** Network plumbing: counted in the inventory, left out of "what is exposed" breakdowns. */
export const NETWORK_SUBTYPES = ["vpc", "subnet", "security_group"];
