import { readFileSync } from 'fs';
import { join } from 'path';
import request from 'supertest';
import { fakeAws } from './helpers/fakeAws';

process.env.JWT_SECRET = 'test-secret-test-secret-test-secret';
delete process.env.SMTP_HOST;
delete process.env.DEV_AUTO_VERIFY;
delete process.env.AI_PROVIDER;

jest.mock('../src/db', () => require('./fakeDb'));
jest.mock('google-auth-library', () => ({ OAuth2Client: class { verifyIdToken = async () => ({ getPayload: () => ({}) }); } }));
jest.mock('../src/services/cloud', () => ({ ...jest.requireActual('../src/services/cloud'), collect: jest.fn() }));

const { prisma, reset } = require('./fakeDb');
const { app } = require('../src/app');
const cloud = require('../src/services/cloud');
const { collectAws } = require('../src/services/cloud/aws');
const sample = (n: string) => JSON.parse(readFileSync(join(__dirname, '../../sample-data', n), 'utf8'));

const ROLE = 'arn:aws:iam::123456789012:role/CloudTraceReadOnly';
const roleConn = (over: any = {}) => ({ provider: 'aws', name: 'Prod AWS', config: { authType: 'role', roleArn: ROLE, externalId: 'ct-0123456789abcdef', regions: ['us-east-1'] }, ...over });
const SECRET_KEY = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';
const keysConn = () => ({ provider: 'aws', name: 'Keys', config: { authType: 'keys', regions: ['eu-west-1'] }, secret: { accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: SECRET_KEY } });

let seq = 0;
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const user = async () => {
  const e = `cc${++seq}@example.com`;
  await request(app).post('/api/auth/register').send({ name: 'Test User', email: e, password: 'password123' });
  prisma._state.users.find((u: any) => u.email === e).emailVerified = true;
  return (await request(app).post('/api/auth/login').send({ email: e, password: 'password123' })).body.token as string;
};
const project = async (t: string) => (await request(app).post('/api/projects').set(auth(t)).send({ name: 'Cloud' })).body.id as string;
const url = (p: string, tail = '') => `/api/projects/${p}/connections${tail}`;

beforeEach(() => {
  reset();
  cloud.collect.mockReset();
  cloud.collect.mockImplementation((_p: string, c: any) => collectAws({ regions: c.regions }, fakeAws()));
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('setup guide', () => {
  it('returns a fresh external id, the exact permissions and ready-to-use artifacts', async () => {
    const t = await user(), p = await project(t);
    const a = await request(app).get(url(p, '/setup/aws')).set(auth(t));
    const b = await request(app).get(url(p, '/setup/aws')).set(auth(t));
    expect(a.status).toBe(200);
    expect(a.body.externalId).toMatch(/^ct-[0-9a-f]{32}$/);
    expect(a.body.externalId).not.toBe(b.body.externalId);
    expect(a.body.artifacts.map((x: any) => x.filename)).toEqual(expect.arrayContaining(['cloudtrace-readonly.yaml', 'cloudtrace-readonly-policy.json']));
    expect(a.body.never.join(' ')).toMatch(/secret values/);
    for (const prov of ['azure', 'gcp']) expect((await request(app).get(url(p, `/setup/${prov}`)).set(auth(t))).status).toBe(404); // AWS is the only supported cloud
    expect((await request(app).get(url(p, '/setup/oracle')).set(auth(t))).status).toBe(404);
  });
  it('requires sign-in and project ownership', async () => {
    const t = await user(), p = await project(t), other = await user();
    expect((await request(app).get(url(p, '/setup/aws'))).status).toBe(401);
    expect((await request(app).get(url(p)).set(auth(other))).status).toBe(404);
    expect((await request(app).post(url(p)).set(auth(other)).send(roleConn())).status).toBe(404);
  });
});

describe('creating connections', () => {
  it('validates identifiers strictly', async () => {
    const t = await user(), p = await project(t);
    const bad = (body: any) => request(app).post(url(p)).set(auth(t)).send(body);
    expect((await bad(roleConn({ config: { ...roleConn().config, roleArn: 'not-an-arn' } }))).status).toBe(422);
    expect((await bad(roleConn({ config: { ...roleConn().config, regions: ['mars-1'] } }))).status).toBe(422);
    expect((await bad(roleConn({ config: { authType: 'role', regions: ['us-east-1'] } }))).status).toBe(422);
    expect((await bad({ provider: 'azure', name: 'x', config: { tenantId: 'a' }, secret: { clientSecret: 'longenoughsecret' } })).status).toBe(422); // not supported
    expect((await bad({ provider: 'gcp', name: 'x', config: { projectId: 'proj-123456' }, secret: {} })).status).toBe(422);
  });

  it('stores secrets encrypted and never returns them', async () => {
    const t = await user(), p = await project(t);
    const r = await request(app).post(url(p)).set(auth(t)).send(keysConn());
    expect(r.status).toBe(201);
    expect(r.body.hasSecret).toBe(true);
    expect(JSON.stringify(r.body)).not.toContain(SECRET_KEY);
    const row = prisma._state.connections[0];
    expect(row.secret).toMatch(/^v1\./);
    expect(JSON.stringify(row)).not.toContain(SECRET_KEY);
    expect(JSON.stringify((await request(app).get(url(p)).set(auth(t))).body)).not.toContain('v1.');
    expect(cloud.decryptSecret(row.secret, row.id)).toMatchObject({ secretAccessKey: SECRET_KEY });
    expect(() => cloud.decryptSecret(row.secret, 'another-connection')).toThrow(); // bound to its own row
  });

  it('a role connection stores no secret at all', async () => {
    const t = await user(), p = await project(t);
    const r = await request(app).post(url(p)).set(auth(t)).send(roleConn());
    expect(r.body.hasSecret).toBe(false);
    expect(prisma._state.connections[0].secret).toBeNull();
  });

  it('allows one live connection per project', async () => {
    const t = await user(), p = await project(t);
    await request(app).post(url(p)).set(auth(t)).send(roleConn());
    expect((await request(app).post(url(p)).set(auth(t)).send(roleConn())).status).toBe(409);
  });
});

describe('testing and syncing', () => {
  it('test reads the account and stores nothing', async () => {
    const t = await user(), p = await project(t);
    const r = await request(app).post(url(p, '/test')).set(auth(t)).send(roleConn());
    expect(r.status).toBe(200);
    expect(r.body.stats.included).toBeGreaterThan(10);
    expect(r.body.identity).toMatch(/CloudTraceReadOnly/);
    expect(prisma._state.connections).toHaveLength(0);
    expect(prisma._state.projects[0].environment).toBeNull();
  });

  it('sync imports the environment, runs the scan and records the outcome', async () => {
    const t = await user(), p = await project(t);
    const c = (await request(app).post(url(p)).set(auth(t)).send(roleConn())).body;
    const r = await request(app).post(url(p, `/${c.id}/sync`)).set(auth(t)).send({});
    expect(r.status).toBe(200);
    expect(r.body.scan.summary.paths).toBeGreaterThan(0);
    expect(r.body.connection.status).toBe('connected');
    expect(r.body.connection.lastSyncAt).toBeTruthy();
    const proj = prisma._state.projects[0];
    expect(proj.environment.provider).toBe('aws');
    expect(proj.environment.resources.length).toBeGreaterThan(10);
    expect(prisma._state.scans).toHaveLength(1);
    const actions = prisma._state.logs.map((l: any) => l.action);
    expect(actions).toEqual(expect.arrayContaining(['connection.create', 'connection.sync']));
  });

  it('marks the connection partial when some reads were denied', async () => {
    cloud.collect.mockImplementation((_p: string, c: any) => collectAws({ regions: c.regions }, fakeAws({ dbInstances: async () => { throw Object.assign(new Error('no'), { name: 'AccessDenied' }); } })));
    const t = await user(), p = await project(t);
    const c = (await request(app).post(url(p)).set(auth(t)).send(roleConn())).body;
    const r = await request(app).post(url(p, `/${c.id}/sync`)).set(auth(t)).send({});
    expect(r.body.connection.status).toBe('partial');
    expect(r.body.gaps.map((g: any) => g.api)).toContain('rds:DescribeDBInstances');
  });

  it('refuses to overwrite an imported environment unless told to', async () => {
    const t = await user(), p = await project(t);
    await request(app).post(`/api/projects/${p}/import`).set(auth(t)).send(sample('safe.json'));
    const c = (await request(app).post(url(p)).set(auth(t)).send(roleConn())).body;
    const first = await request(app).post(url(p, `/${c.id}/sync`)).set(auth(t)).send({});
    expect(first.status).toBe(409);
    expect(first.body.details.code).toBe('REPLACE_REQUIRED');
    expect((await request(app).post(url(p, `/${c.id}/sync`)).set(auth(t)).send({ replace: true })).status).toBe(200);
    // once this connection owns the environment, later syncs need no confirmation
    expect((await request(app).post(url(p, `/${c.id}/sync`)).set(auth(t)).send({})).status).toBe(200);
  });

  it('reports a failed sync clearly and keeps the previous environment', async () => {
    const t = await user(), p = await project(t);
    const c = (await request(app).post(url(p)).set(auth(t)).send(roleConn())).body;
    await request(app).post(url(p, `/${c.id}/sync`)).set(auth(t)).send({});
    const before = prisma._state.projects[0].environment;
    cloud.collect.mockRejectedValue(new Error('AWS refused to let CloudTrace assume the role.'));
    const r = await request(app).post(url(p, `/${c.id}/sync`)).set(auth(t)).send({});
    expect(r.status).toBe(502);
    expect(r.body.error).toMatch(/assume the role/);
    expect(r.body.connection.status).toBe('error');
    expect(prisma._state.projects[0].environment).toBe(before);
    const list = (await request(app).get(url(p)).set(auth(t))).body;
    expect(list[0].lastError).toMatch(/assume the role/);
  });

  it('never writes credentials to the audit log', async () => {
    const t = await user(), p = await project(t);
    const c = (await request(app).post(url(p)).set(auth(t)).send(keysConn())).body;
    await request(app).post(url(p, `/${c.id}/sync`)).set(auth(t)).send({});
    const logs = JSON.stringify(prisma._state.logs);
    expect(logs).not.toContain(SECRET_KEY);
    expect(logs).not.toContain('AKIAIOSFODNN7EXAMPLE');
  });

  it("another user cannot sync or delete someone else's connection", async () => {
    const t = await user(), p = await project(t), other = await user();
    const c = (await request(app).post(url(p)).set(auth(t)).send(roleConn())).body;
    expect((await request(app).post(url(p, `/${c.id}/sync`)).set(auth(other)).send({})).status).toBe(404);
    expect((await request(app).delete(url(p, `/${c.id}`)).set(auth(other))).status).toBe(404);
  });

  it('deleting a connection keeps the analysed environment', async () => {
    const t = await user(), p = await project(t);
    const c = (await request(app).post(url(p)).set(auth(t)).send(roleConn())).body;
    await request(app).post(url(p, `/${c.id}/sync`)).set(auth(t)).send({});
    expect((await request(app).delete(url(p, `/${c.id}`)).set(auth(t))).status).toBe(204);
    expect(prisma._state.connections).toHaveLength(0);
    expect(prisma._state.projects[0].environment).toBeTruthy();
  });
});
