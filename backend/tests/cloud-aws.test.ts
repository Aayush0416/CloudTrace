import { collectAws } from '../src/services/cloud/aws';
import { parseEnvironment } from '../src/services/parser';
import { analyze } from '../src/analyze';
import { fakeAws } from './helpers/fakeAws';

const run = (over = {}) => collectAws({ regions: ['us-east-1'] }, fakeAws(over));
const by = (r: any, id: string) => r.environment.resources.find((x: any) => x.id === id);

describe('AWS collector', () => {
  it('produces an environment the engine accepts, and attack paths through it', async () => {
    const r = await run();
    expect(() => parseEnvironment(r.environment)).not.toThrow();
    const out = analyze(r.environment);
    expect(out.paths.length).toBeGreaterThan(0);
    const viaAlb = out.paths.find((p: any) => p.nodes.includes('lb:us-east-1:web') && p.nodes.includes('i-app') && p.nodes.includes('s3:prod-customer-data'));
    expect(viaAlb).toBeTruthy(); // internet -> ALB -> instance -> role -> customer data
    expect(out.findings.length).toBeGreaterThan(0);
  });

  it('maps exposure correctly', async () => {
    const r = await run();
    expect(by(r, 'lb:us-east-1:web').public).toBe(true);
    expect(by(r, 'i-bastion').public).toBe(true);
    expect(by(r, 'i-app').public).toBe(false);
    expect(by(r, 'i-old')).toBeUndefined(); // terminated instances are skipped
    expect(by(r, 's3:public-assets').public).toBe(true);
    expect(by(r, 's3:prod-customer-data').public).toBe(false); // all four public-access blocks on
    expect(by(r, 'lambda:us-east-1:webhook').public).toBe(true); // function URL without auth
    expect(by(r, 'api:us-east-1:abc123').public).toBe(true);
    expect(by(r, 'sg-ssh').properties.ingress).toEqual(expect.arrayContaining([{ port: 22, source: 'internet' }]));
    expect(by(r, 'sg-app').properties.ingress).toEqual([{ port: 8080, source: 'sg-web' }]);
    expect(by(r, 's3:prod-customer-data').criticality).toBe('high'); // name hints at production customer data
  });

  it('links compute to roles and load balancers to targets', async () => {
    const r = await run();
    expect(by(r, 'i-app').relationships).toEqual(expect.arrayContaining([{ type: 'uses', target: 'iam:role:app' }, { type: 'runs_on', target: 'subnet-priv' }]));
    expect(by(r, 'lb:us-east-1:web').relationships).toEqual(expect.arrayContaining([{ type: 'connects_to', target: 'i-app' }]));
    expect(by(r, 'lambda:us-east-1:webhook').relationships).toEqual(expect.arrayContaining([{ type: 'uses', target: 'iam:role:open' }]));
  });

  it('evaluates IAM: wildcards, resource scoping, explicit deny, group policies, trust', async () => {
    const r = await run();
    const app = by(r, 'iam:role:app');
    expect(app.permissions).toEqual(expect.arrayContaining([
      { action: 'admin', target: 's3:prod-customer-data' }, // s3:* on that bucket
      { action: 'read', target: 'secret:us-east-1:db-creds' }, // GetSecretValue on *
    ]));
    expect(app.permissions.find((p: any) => p.target === 's3:logs')).toBeUndefined(); // never granted, and explicitly denied
    expect(app.permissions.find((p: any) => p.target === 's3:public-assets')).toBeUndefined(); // not in its resource list
    // ci user gets AssumeRole through its group; deploy trusts the account root
    expect(by(r, 'iam:user:ci').relationships).toEqual([{ type: 'assumes', target: 'iam:role:deploy' }]);
    // AWS-managed AdministratorAccess is resolved: deploy is full admin and critical
    expect(by(r, 'iam:role:deploy').criticality).toBe('critical');
    expect(by(r, 'iam:role:deploy').permissions.length).toBeGreaterThan(3);
    // anyone-can-assume trust becomes internet reachability
    expect(by(r, 'iam:role:open').public).toBe(true);
    expect(by(r, 'iam:role:AWSServiceRoleForX')).toBeUndefined();
  });

  it('keeps going when a read is denied and says exactly which one', async () => {
    const r = await run({ rdsDenied: undefined, dbInstances: async () => { throw Object.assign(new Error('not authorized'), { name: 'AccessDenied' }); } });
    expect(r.gaps.map((g) => g.api)).toContain('rds:DescribeDBInstances');
    expect(by(r, 'rds:us-east-1:orders')).toBeUndefined();
    expect(by(r, 'i-app')).toBeTruthy(); // everything else still collected
    expect(() => parseEnvironment(r.environment)).not.toThrow();
  });

  it('reports unresolved AWS-managed policies instead of silently under-reporting', async () => {
    const base = await fakeAws().iamDetails();
    const r = await run({ iamDetails: async () => ({ ...base, policies: [], unresolvedManaged: ['arn:aws:iam::aws:policy/AdministratorAccess'] }) });
    expect(r.gaps.map((g) => g.api)).toContain('iam:GetPolicyVersion');
    expect(r.warnings.join(' ')).toMatch(/AdministratorAccess/);
  });

  it('fails fast with the real error when credentials are wrong', async () => {
    await expect(run({ identity: async () => { throw new Error('bad creds'); } })).rejects.toThrow('bad creds');
  });

  it('stays inside the engine limits for a very large account', async () => {
    const many = Array.from({ length: 700 }, (_, i) => ({ InstanceId: `i-${i}`, State: { Name: 'running' }, SubnetId: 'subnet-priv', SecurityGroups: [{ GroupId: 'sg-app' }] }));
    const r = await run({ instances: async () => many });
    expect(r.environment.resources.length).toBeLessThanOrEqual(500);
    expect(r.stats.omitted).toBeGreaterThan(0);
    expect(r.warnings.join(' ')).toMatch(/left out/);
    expect(() => parseEnvironment(r.environment)).not.toThrow();
  });
});

describe('practice stack (infra/aws/sample-practice-stack.yaml)', () => {
  it('produces the attack path it is meant to teach: internet -> public Lambda -> role -> critical bucket', async () => {
    const A = '111122223333';
    const doc = (s: any[]) => encodeURIComponent(JSON.stringify({ Version: '2012-10-17', Statement: s }));
    const gw = fakeAws({
      vpcs: async () => [], subnets: async () => [], securityGroups: async () => [], instances: async () => [], loadBalancers: async () => [], dbInstances: async () => [], secrets: async () => [], restApis: async () => [], httpApis: async () => [],
      buckets: async () => [{ Name: 'practice-databucket-abc' }],
      bucketPosture: async () => ({ blockPublicAcls: true, blockPublicPolicy: true, ignorePublicAcls: true, restrictPublicBuckets: true, policyIsPublic: false, encrypted: true, tags: [{ Key: 'cloudtrace:criticality', Value: 'critical' }], denied: [] }),
      iamDetails: async () => ({ users: [], groups: [], policies: [], roles: [{
        RoleName: 'practice-WebhookRole', Arn: `arn:aws:iam::${A}:role/practice-WebhookRole`, Path: '/',
        AssumeRolePolicyDocument: doc([{ Effect: 'Allow', Principal: { Service: 'lambda.amazonaws.com' }, Action: 'sts:AssumeRole' }]),
        RolePolicyList: [{ PolicyDocument: doc([{ Effect: 'Allow', Action: 's3:*', Resource: ['arn:aws:s3:::practice-databucket-abc', 'arn:aws:s3:::practice-databucket-abc/*'] }]) }], AttachedManagedPolicies: [],
      }] }),
      functions: async () => [{ FunctionName: 'practice-WebhookFunction', FunctionArn: `arn:aws:lambda:us-east-1:${A}:function:practice-WebhookFunction`, Role: `arn:aws:iam::${A}:role/practice-WebhookRole`, VpcConfig: {} }],
      functionUrlAuth: async () => 'NONE',
    });
    const r = await collectAws({ regions: ['us-east-1'] }, gw);
    const out: any = analyze(r.environment);
    const p = out.paths.find((x: any) => x.nodes.includes('lambda:us-east-1:practice-WebhookFunction') && x.nodes.includes('s3:practice-databucket-abc'));
    expect(p).toBeTruthy();
    expect(p.nodes).toContain('iam:role:practice-WebhookRole');
    expect(out.findings.length).toBeGreaterThan(0);
  });
});
