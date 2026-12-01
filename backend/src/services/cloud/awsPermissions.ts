/**
 * Single source of truth for what the AWS collector calls. The IAM policy in docs and infra/ is generated from this
 * list (npm run cloud:policies) and a test fails if the committed files drift, so documentation can never ask for
 * more or less than the code actually uses.
 */
export const AWS_READ_ACTIONS = [
  "ec2:DescribeVpcs",
  "ec2:DescribeSubnets",
  "ec2:DescribeSecurityGroups",
  "ec2:DescribeInstances",
  "elasticloadbalancing:DescribeLoadBalancers",
  "elasticloadbalancing:DescribeTargetGroups",
  "elasticloadbalancing:DescribeTargetHealth",
  "s3:ListAllMyBuckets",
  "s3:GetBucketPublicAccessBlock",
  "s3:GetBucketPolicyStatus",
  "s3:GetBucketAcl",
  "s3:GetEncryptionConfiguration",
  "s3:GetBucketTagging",
  "iam:GetAccountAuthorizationDetails",
  "iam:GetPolicy",
  "iam:GetPolicyVersion",
  "lambda:ListFunctions",
  "lambda:GetFunctionUrlConfig",
  "lambda:GetPolicy",
  "rds:DescribeDBInstances",
  "secretsmanager:ListSecrets",
  "apigateway:GET",
] as const;

/** Data-plane actions that stay explicitly denied: CloudTrace maps configuration and never reads your data. */
export const AWS_DENIED_DATA_ACTIONS = [
  "s3:GetObject",
  "s3:GetObjectVersion",
  "secretsmanager:GetSecretValue",
  "ssm:GetParameter",
  "ssm:GetParameters",
  "ssm:GetParametersByPath",
  "kms:Decrypt",
  "dynamodb:GetItem",
  "dynamodb:Query",
  "dynamodb:Scan",
  "rds-data:ExecuteStatement",
  "lambda:InvokeFunction",
  "sqs:ReceiveMessage",
] as const;

export function awsPolicyDocument() {
  return {
    Version: "2012-10-17",
    Statement: [
      { Sid: "CloudTraceReadOnlyConfiguration", Effect: "Allow", Action: [...AWS_READ_ACTIONS], Resource: "*" },
      { Sid: "CloudTraceNeverReadsData", Effect: "Deny", Action: [...AWS_DENIED_DATA_ACTIONS], Resource: "*" },
    ],
  };
}

/** CloudFormation template that creates the cross-account role. `trustedAccount` is the AWS account CloudTrace runs in. */
export function awsCloudFormation(trustedAccount = "<CLOUDTRACE_ACCOUNT_ID>") {
  const doc = awsPolicyDocument();
  const list = (xs: readonly string[], pad: string) => xs.map((x) => `${pad}- ${x}`).join("\n");
  return `AWSTemplateFormatVersion: "2010-09-09"
Description: Read-only role that lets CloudTrace map your AWS configuration. It cannot read data or change anything.
Parameters:
  ExternalId:
    Type: String
    Description: The ExternalId shown in CloudTrace (protects against the confused-deputy problem).
    MinLength: 8
    NoEcho: false
  TrustedAccountId:
    Type: String
${/^\d{12}$/.test(trustedAccount) ? `    Default: "${trustedAccount}"\n` : ""}    Description: AWS account id that CloudTrace runs in.
    AllowedPattern: "^[0-9]{12}$"
Resources:
  CloudTraceReadOnlyRole:
    Type: AWS::IAM::Role
    Properties:
      RoleName: CloudTraceReadOnly
      MaxSessionDuration: 3600
      AssumeRolePolicyDocument:
        Version: "2012-10-17"
        Statement:
          - Effect: Allow
            Principal:
              AWS: !Sub "arn:\${AWS::Partition}:iam::\${TrustedAccountId}:root"
            Action: sts:AssumeRole
            Condition:
              StringEquals:
                sts:ExternalId: !Ref ExternalId
      Policies:
        - PolicyName: CloudTraceReadOnlyConfiguration
          PolicyDocument:
            Version: "2012-10-17"
            Statement:
              - Sid: CloudTraceReadOnlyConfiguration
                Effect: Allow
                Action:
${list(doc.Statement[0].Action, "                  ")}
                Resource: "*"
              - Sid: CloudTraceNeverReadsData
                Effect: Deny
                Action:
${list(doc.Statement[1].Action, "                  ")}
                Resource: "*"
Outputs:
  RoleArn:
    Description: Paste this into CloudTrace
    Value: !GetAtt CloudTraceReadOnlyRole.Arn
`;
}
