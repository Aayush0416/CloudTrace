import type { AwsGateway } from '../../src/services/cloud/aws';

const A = '111122223333';
const doc = (s: any[]) => ({ Version: '2012-10-17', Statement: s });
const enc = (d: any) => encodeURIComponent(JSON.stringify(d)); // IAM returns URL-encoded documents

/** A small but realistic AWS account: ALB -> app instance -> role -> data, plus a few classic misconfigurations. */
export function fakeAws(over: Partial<AwsGateway> = {}): AwsGateway {
  const gw: AwsGateway = {
    identity: async () => ({ account: A, arn: `arn:aws:sts::${A}:assumed-role/CloudTraceReadOnly/CloudTraceScan` }),
    vpcs: async () => [{ VpcId: 'vpc-1', Tags: [{ Key: 'Name', Value: 'prod' }] }],
    subnets: async () => [
      { SubnetId: 'subnet-pub', VpcId: 'vpc-1', Tags: [{ Key: 'Name', Value: 'public' }] },
      { SubnetId: 'subnet-priv', VpcId: 'vpc-1', Tags: [{ Key: 'Name', Value: 'private' }] },
    ],
    securityGroups: async () => [
      { GroupId: 'sg-web', GroupName: 'web', IpPermissions: [{ IpProtocol: 'tcp', FromPort: 443, ToPort: 443, IpRanges: [{ CidrIp: '0.0.0.0/0' }] }] },
      { GroupId: 'sg-app', GroupName: 'app', IpPermissions: [{ IpProtocol: 'tcp', FromPort: 8080, ToPort: 8080, UserIdGroupPairs: [{ GroupId: 'sg-web', UserId: A }] }] },
      { GroupId: 'sg-ssh', GroupName: 'ssh', IpPermissions: [{ IpProtocol: 'tcp', FromPort: 22, ToPort: 22, IpRanges: [{ CidrIp: '0.0.0.0/0' }], Ipv6Ranges: [{ CidrIpv6: '::/0' }] }] },
      { GroupId: 'sg-db', GroupName: 'db', IpPermissions: [{ IpProtocol: 'tcp', FromPort: 5432, ToPort: 5432, UserIdGroupPairs: [{ GroupId: 'sg-app', UserId: A }] }] },
    ],
    instances: async () => [
      { InstanceId: 'i-app', State: { Name: 'running' }, SubnetId: 'subnet-priv', SecurityGroups: [{ GroupId: 'sg-app' }], IamInstanceProfile: { Arn: `arn:aws:iam::${A}:instance-profile/app` }, Tags: [{ Key: 'Name', Value: 'app-server' }] },
      { InstanceId: 'i-bastion', State: { Name: 'running' }, SubnetId: 'subnet-pub', PublicIpAddress: '3.3.3.3', SecurityGroups: [{ GroupId: 'sg-ssh' }], Tags: [{ Key: 'Name', Value: 'bastion' }] },
      { InstanceId: 'i-old', State: { Name: 'terminated' } },
    ],
    loadBalancers: async () => [{ LoadBalancerArn: 'arn:lb/web', LoadBalancerName: 'web', Scheme: 'internet-facing', SecurityGroups: ['sg-web'], AvailabilityZones: [{ SubnetId: 'subnet-pub' }] }],
    targetGroups: async () => [{ TargetGroupArn: 'arn:tg/app', LoadBalancerArns: ['arn:lb/web'] }],
    targetHealth: async () => [{ Target: { Id: 'i-app' } }],
    buckets: async () => [{ Name: 'public-assets' }, { Name: 'prod-customer-data' }, { Name: 'logs' }],
    bucketPosture: async (n) =>
      n === 'public-assets'
        ? { policyIsPublic: true, aclIsPublic: false, encrypted: true, denied: [] }
        : n === 'prod-customer-data'
          ? { blockPublicAcls: true, blockPublicPolicy: true, ignorePublicAcls: true, restrictPublicBuckets: true, policyIsPublic: false, encrypted: true, denied: [] }
          : { policyIsPublic: false, aclIsPublic: false, denied: [] },
    iamDetails: async () => ({
      users: [{ UserName: 'ci', Arn: `arn:aws:iam::${A}:user/ci`, GroupList: ['deployers'], UserPolicyList: [], AttachedManagedPolicies: [] }],
      groups: [{ GroupName: 'deployers', GroupPolicyList: [{ PolicyDocument: enc(doc([{ Effect: 'Allow', Action: 'sts:AssumeRole', Resource: `arn:aws:iam::${A}:role/deploy` }])) }], AttachedManagedPolicies: [] }],
      roles: [
        {
          RoleName: 'app', Arn: `arn:aws:iam::${A}:role/app`, Path: '/', AssumeRolePolicyDocument: enc(doc([{ Effect: 'Allow', Principal: { Service: 'ec2.amazonaws.com' }, Action: 'sts:AssumeRole' }])),
          InstanceProfileList: [{ Arn: `arn:aws:iam::${A}:instance-profile/app` }],
          RolePolicyList: [{ PolicyDocument: enc(doc([
            { Effect: 'Allow', Action: 's3:*', Resource: ['arn:aws:s3:::prod-customer-data', 'arn:aws:s3:::prod-customer-data/*'] },
            { Effect: 'Allow', Action: 'secretsmanager:GetSecretValue', Resource: '*' },
            { Effect: 'Deny', Action: 's3:*', Resource: 'arn:aws:s3:::logs/*' },
          ])) }],
          AttachedManagedPolicies: [],
        },
        { RoleName: 'deploy', Arn: `arn:aws:iam::${A}:role/deploy`, Path: '/', AssumeRolePolicyDocument: enc(doc([{ Effect: 'Allow', Principal: { AWS: `arn:aws:iam::${A}:root` }, Action: 'sts:AssumeRole' }])), RolePolicyList: [], AttachedManagedPolicies: [{ PolicyArn: 'arn:aws:iam::aws:policy/AdministratorAccess' }] },
        { RoleName: 'open', Arn: `arn:aws:iam::${A}:role/open`, Path: '/', AssumeRolePolicyDocument: enc(doc([{ Effect: 'Allow', Principal: { AWS: '*' }, Action: 'sts:AssumeRole' }])), RolePolicyList: [{ PolicyDocument: enc(doc([{ Effect: 'Allow', Action: 's3:GetObject', Resource: 'arn:aws:s3:::public-assets/*' }])) }], AttachedManagedPolicies: [] },
        { RoleName: 'AWSServiceRoleForX', Arn: `arn:aws:iam::${A}:role/aws-service-role/x/AWSServiceRoleForX`, Path: '/aws-service-role/x/', AssumeRolePolicyDocument: enc(doc([])), RolePolicyList: [], AttachedManagedPolicies: [] },
      ],
      policies: [{ Arn: 'arn:aws:iam::aws:policy/AdministratorAccess', DefaultVersionId: 'v1', PolicyVersionList: [{ VersionId: 'v1', IsDefaultVersion: true, Document: enc(doc([{ Effect: 'Allow', Action: '*', Resource: '*' }])) }] }],
    }),
    functions: async () => [{ FunctionName: 'webhook', FunctionArn: `arn:aws:lambda:us-east-1:${A}:function:webhook`, Role: `arn:aws:iam::${A}:role/open`, VpcConfig: {} }],
    functionUrlAuth: async () => 'NONE',
    functionPolicy: async () => null,
    dbInstances: async () => [{ DBInstanceIdentifier: 'orders', DBInstanceArn: `arn:aws:rds:us-east-1:${A}:db:orders`, PubliclyAccessible: false, StorageEncrypted: true, VpcSecurityGroups: [{ VpcSecurityGroupId: 'sg-db' }], DBSubnetGroup: { Subnets: [{ SubnetIdentifier: 'subnet-priv' }] }, Engine: 'postgres' }],
    secrets: async () => [{ ARN: `arn:aws:secretsmanager:us-east-1:${A}:secret:db-creds-AbCd`, Name: 'db-creds' }],
    restApis: async () => [{ id: 'abc123', name: 'orders-api', endpointConfiguration: { types: ['REGIONAL'] } }],
    httpApis: async () => [],
  };
  return { ...gw, ...over };
}
