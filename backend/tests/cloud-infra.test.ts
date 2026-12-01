import { readFileSync } from 'fs';
import { join } from 'path';
import { infraFiles } from '../scripts/gen-cloud-policies';
import { AWS_DENIED_DATA_ACTIONS, AWS_READ_ACTIONS } from '../src/services/cloud/awsPermissions';

const root = join(__dirname, '../..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

/** Every AWS operation the SDK adapter performs, and the IAM action that authorises it. */
const OP_TO_ACTION: Record<string, string | null> = {
  GetCallerIdentity: null, // sts:GetCallerIdentity needs no permission
  DescribeVpcs: 'ec2:DescribeVpcs',
  DescribeSubnets: 'ec2:DescribeSubnets',
  DescribeSecurityGroups: 'ec2:DescribeSecurityGroups',
  DescribeInstances: 'ec2:DescribeInstances',
  DescribeLoadBalancers: 'elasticloadbalancing:DescribeLoadBalancers',
  DescribeTargetGroups: 'elasticloadbalancing:DescribeTargetGroups',
  DescribeTargetHealth: 'elasticloadbalancing:DescribeTargetHealth',
  ListBuckets: 's3:ListAllMyBuckets',
  GetPublicAccessBlock: 's3:GetBucketPublicAccessBlock',
  GetBucketPolicyStatus: 's3:GetBucketPolicyStatus',
  GetBucketAcl: 's3:GetBucketAcl',
  GetBucketEncryption: 's3:GetEncryptionConfiguration',
  GetBucketTagging: 's3:GetBucketTagging',
  GetAccountAuthorizationDetails: 'iam:GetAccountAuthorizationDetails',
  GetPolicy: 'iam:GetPolicy', // the Lambda GetPolicy import is aliased, see below
  GetPolicyVersion: 'iam:GetPolicyVersion',
  ListFunctions: 'lambda:ListFunctions',
  GetFunctionUrlConfig: 'lambda:GetFunctionUrlConfig',
  GetLambdaPolicy: 'lambda:GetPolicy',
  DescribeDBInstances: 'rds:DescribeDBInstances',
  ListSecrets: 'secretsmanager:ListSecrets',
  GetRestApis: 'apigateway:GET',
  GetApis: 'apigateway:GET',
};

describe('cloud setup files', () => {
  it('committed infra files match what the code generates (run: npm run cloud:policies)', () => {
    for (const [file, content] of Object.entries(infraFiles())) expect(read(`infra/${file}`)).toBe(content);
  });

  it('the AWS adapter uses exactly the operations the policy grants: no more, no less', () => {
    const src = readFileSync(join(__dirname, '../src/services/cloud/awsSdk.ts'), 'utf8');
    const used = new Set<string>();
    for (const m of src.matchAll(/\bnew (\w+)Command\(/g)) used.add(m[1] === 'GetLambdaPolicy' ? 'GetLambdaPolicy' : m[1]);
    for (const m of src.matchAll(/\bpaginate(\w+)\(/g)) used.add(m[1]);
    const unknown = [...used].filter((op) => !(op in OP_TO_ACTION));
    expect(unknown).toEqual([]); // a new API call must be added here, which forces the policy to be reviewed
    const needed = new Set([...used].map((op) => OP_TO_ACTION[op]).filter(Boolean) as string[]);
    expect([...needed].sort()).toEqual([...AWS_READ_ACTIONS].sort());
  });

  it('only ever requests read-only permissions', () => {
    for (const a of AWS_READ_ACTIONS) expect(a).toMatch(/^[a-z0-9-]+:(Describe|List|Get)/i);
    expect(AWS_READ_ACTIONS.filter((a) => (AWS_DENIED_DATA_ACTIONS as readonly string[]).includes(a))).toEqual([]);
  });

  it('the AWS trust policy requires an external id', () => {
    const t = JSON.parse(read('infra/aws/cloudtrace-trust-policy.json'));
    expect(t.Statement[0].Condition.StringEquals['sts:ExternalId']).toBeTruthy();
  });
});
