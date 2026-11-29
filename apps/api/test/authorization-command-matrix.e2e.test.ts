import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';

import { offlineGrantProofPayload } from '@uconext/shared';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { configureApi } from '../src/configure-api.js';
import { runMigrations } from '../src/database/migrate.js';
import { createGlobalUser } from '../src/modules/auth/global-user.repository.js';
import { discoverRoutes } from './support/nest-routes.js';

/**
 * T236K2–K4: role × command HTTP matrix with valid payloads and real resources.
 *
 * Every protected mutating route has a row. Each scenario runs in a fresh
 * organization so documents, settings and barriers never collide, and the
 * whole tenant (every table with organization_id) is compared before/after a
 * rejection. Actors are persisted memberships behind a login that belongs to
 * uco_app without BYPASSRLS. A rejection only counts when it is 403
 * problem+json with the stable code of the row; 400/404 never prove
 * authorization because every payload below would succeed for an allowed role.
 */
const roles = ['OWNER', 'ADMIN', 'CASHIER', 'EMPLOYEE'] as const;
type Role = typeof roles[number];
type Method = 'POST' | 'PATCH' | 'PUT' | 'DELETE';
interface Call { readonly method: Method; readonly path: string; readonly body?: object; readonly version?: number }
/** `assigned` targets the actor's branch; `outside` targets a branch of the same tenant outside non-owner scope. */
type Target = 'assigned' | 'outside';
interface Outcome { readonly status: number; readonly code: string }
interface Row {
  readonly route: string;
  readonly label?: string;
  readonly rf: string;
  readonly allowed: readonly Role[];
  /** 403 code for roles outside `allowed`. */
  readonly deny: string;
  /** Branch-scoped command: non-owner allowed roles are rejected outside their branches, OWNER is not (RF-22/RF-23). */
  readonly scope?: string;
  /** RF-29: after the assigned branch is deactivated, allowed roles get this rejection. */
  readonly inactive?: Outcome;
  /** Allowed roles reach this domain outcome instead of 2xx (documented per row). */
  readonly allowedOutcome?: Outcome;
  readonly build: (f: Fixture, actor: Role, target: Target) => Promise<Call>;
}

interface Session { readonly id: string; readonly deviceId: string; readonly registerId: string; readonly branchId: string; readonly owner: Role }
interface Fixture {
  readonly org: string;
  /** Assigned to every non-owner membership. */
  readonly branch: string;
  /** Also assigned: a second branch inside scope, used as transfer destination. */
  readonly second: string;
  /** Same tenant, outside every non-owner scope. */
  readonly outside: string;
  readonly members: Record<Role, string>;
  readonly item: string;
  readonly supplier: string;
  readonly customer: string;
  readonly expenseCategory: string;
}

/** Authentication bookkeeping written by the guards on every request, as in the route matrix. */
const authenticationTables = new Set(['auth_sessions', 'security_rate_limits']);
const origin = 'http://localhost:3000';
const password = 'command-matrix-password';
const cashCapable = new Set<Role>(['OWNER', 'ADMIN', 'CASHIER']);
const owner: readonly Role[] = ['OWNER'];
const managers: readonly Role[] = ['OWNER', 'ADMIN'];
const pos: readonly Role[] = ['OWNER', 'ADMIN', 'CASHIER'];
const stock: readonly Role[] = ['OWNER', 'ADMIN', 'EMPLOYEE'];

describe('T236K2–K4 role × command HTTP matrix with real memberships and PostgreSQL', () => {
  let app: INestApplication, container: StartedPostgreSqlContainer, pool: Pool;
  const users = {} as Record<Role, string>;
  const sessions = {} as Record<Role, { cookie: string; csrf: string }>;
  const deviceKey = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const devicePem = deviceKey.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const offlineSigner = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const ingestion = generateKeyPairSync('rsa', { modulusLength: 3072 });
  const environment = ['DATABASE_URL', 'DEVICE_CERTIFICATE_KEY', 'OFFLINE_SIGNING_PRIVATE_KEY', 'OFFLINE_SIGNING_KEY_ID', 'OFFLINE_INGESTION_KEYS'] as const;
  const previous = Object.fromEntries(environment.map(name => [name, process.env[name]]));
  let tenantTables: string[] = [];

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start();
    await runMigrations(container.getConnectionUri());
    pool = new Pool({ connectionString: container.getConnectionUri() });
    for (const role of roles) users[role] = (await createGlobalUser(pool, { email: `${role.toLowerCase()}@command-matrix.example`, password })).id;
    tenantTables = (await pool.query<{ name: string }>(`SELECT c.table_name AS name FROM information_schema.columns c
      JOIN pg_tables t ON t.schemaname=c.table_schema AND t.tablename=c.table_name
      WHERE c.table_schema='public' AND c.column_name='organization_id' ORDER BY 1`)).rows.map(row => row.name);
    await pool.query("CREATE ROLE command_matrix_runtime LOGIN PASSWORD 'runtime-password' IN ROLE uco_app");
    const runtimeUrl = new URL(container.getConnectionUri());
    runtimeUrl.username = 'command_matrix_runtime'; runtimeUrl.password = 'runtime-password';
    process.env.DATABASE_URL = runtimeUrl.toString();
    process.env.DEVICE_CERTIFICATE_KEY = Buffer.alloc(32, 7).toString('base64url');
    process.env.OFFLINE_SIGNING_PRIVATE_KEY = offlineSigner.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
    process.env.OFFLINE_SIGNING_KEY_ID = 'command-matrix';
    process.env.OFFLINE_INGESTION_KEYS = JSON.stringify({ activeKeyId: 'command-matrix', keys: {
      'command-matrix': ingestion.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString() } });
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApi(module.createNestApplication()); await app.init();
    for (const role of roles) {
      const login = await request(app.getHttpServer()).post('/api/v1/auth/login').set('Origin', origin)
        .send({ email: `${role.toLowerCase()}@command-matrix.example`, password }).expect(204);
      const cookie = (login.headers['set-cookie'] as string[] | undefined)?.[0]?.split(';')[0] ?? '';
      const csrf = await request(app.getHttpServer()).get('/api/v1/auth/csrf').set('Cookie', cookie).expect(200);
      sessions[role] = { cookie, csrf: String((csrf.body as { csrfToken: string }).csrfToken) };
    }
  }, 240_000);

  afterAll(async () => {
    await app?.close(); await pool?.end(); await container?.stop();
    for (const name of environment) {
      if (previous[name] === undefined) delete process.env[name]; else process.env[name] = previous[name];
    }
  });

  async function fixture(): Promise<Fixture> {
    const org = randomUUID(), branch = randomUUID(), second = randomUUID(), outside = randomUUID();
    await pool.query("INSERT INTO organizations(id,name,base_currency,timezone) VALUES ($1,'Matrix','ARS','UTC')", [org]);
    await pool.query("INSERT INTO branches(id,organization_id,name) VALUES ($1,$4,'Assigned'),($2,$4,'Second'),($3,$4,'Outside')", [branch, second, outside, org]);
    const members = {} as Record<Role, string>;
    for (const role of roles) {
      members[role] = randomUUID();
      await pool.query('INSERT INTO memberships(id,organization_id,user_id,role) VALUES ($1,$2,$3,$4)', [members[role], org, users[role], role]);
      if (role !== 'OWNER') {
        await pool.query('INSERT INTO membership_branches(organization_id,membership_id,branch_id) VALUES ($1,$2,$3),($1,$2,$4)', [org, members[role], branch, second]);
      }
    }
    await pool.query("INSERT INTO payment_method_settings(organization_id,method,enabled) VALUES ($1,'CASH',true),($1,'TRANSFER',true) ON CONFLICT (organization_id,method) DO UPDATE SET enabled=true", [org]);
    const item = randomUUID(), supplier = randomUUID(), customer = randomUUID(), expenseCategory = randomUUID();
    await pool.query(`INSERT INTO catalog_items(id,organization_id,name,type,base_unit,price,price_version,track_inventory)
      VALUES ($1,$2,'Stocked','PRODUCT','UNIT','10.00',1,true)`, [item, org]);
    await pool.query("UPDATE branch_stocks SET quantity='5' WHERE organization_id=$1 AND item_id=$2", [org, item]);
    await pool.query("INSERT INTO suppliers(id,organization_id,name) VALUES ($1,$2,'Supplier')", [supplier, org]);
    await pool.query("INSERT INTO customers(id,organization_id,name,status) VALUES ($1,$2,'Customer','ACTIVE')", [customer, org]);
    await pool.query("INSERT INTO expense_categories(id,organization_id,name) VALUES ($1,$2,'Expenses')", [expenseCategory, org]);
    return { org, branch, second, outside, members, item, supplier, customer, expenseCategory };
  }

  function send(role: Role, f: Fixture, call: Call) {
    const agent = request(app.getHttpServer()), path = `/api/v1/${call.path}`;
    const pending = call.method === 'POST' ? agent.post(path) : call.method === 'PATCH' ? agent.patch(path)
      : call.method === 'PUT' ? agent.put(path) : agent.delete(path);
    pending.set('Origin', origin).set('Cookie', sessions[role].cookie).set('X-CSRF-Token', sessions[role].csrf)
      .set('X-Organization-Id', f.org).set('Idempotency-Key', randomUUID()).set('Content-Type', 'application/json');
    if (call.version !== undefined) pending.set('If-Match', `"${call.version}"`);
    return pending.send(call.body ?? {});
  }

  /** Setup through the real API; a failure here is a fixture defect, not a matrix result. */
  async function setup(role: Role, f: Fixture, call: Call): Promise<Record<string, unknown>> {
    const response = await send(role, f, call);
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`setup ${call.method} ${call.path} as ${role} → ${response.status} ${JSON.stringify(response.body)}`);
    }
    return response.body as Record<string, unknown>;
  }

  /** Every tenant-scoped table, the organization row and global accounts, hashed in one round trip. */
  async function snapshot(org: string): Promise<Record<string, string>> {
    const parts = tenantTables.filter(name => !authenticationTables.has(name)).map(name =>
      `SELECT '${name}' AS name, coalesce(md5(string_agg(to_jsonb(t)::text, '|' ORDER BY to_jsonb(t)::text)),'') AS hash FROM "${name}" t WHERE organization_id=$1`);
    parts.push("SELECT 'organizations', md5(to_jsonb(o)::text) FROM organizations o WHERE id=$1");
    parts.push("SELECT 'users', count(*)::text FROM users");
    const rows = (await pool.query<{ name: string; hash: string }>(parts.join(' UNION ALL '), [org])).rows;
    return Object.fromEntries(rows.map(row => [row.name, row.hash]));
  }

  const operator = (actor: Role): Role => cashCapable.has(actor) ? actor : 'CASHIER';
  const branchOf = (f: Fixture, target: Target) => target === 'assigned' ? f.branch : f.outside;

  async function openSession(f: Fixture, branchId: string, role: Role, state: 'OPEN' | 'CONFLICTED' = 'OPEN'): Promise<Session> {
    const id = randomUUID(), deviceId = randomUUID(), registerId = randomUUID();
    await pool.query('INSERT INTO cash_registers(id,organization_id,branch_id,name) VALUES ($1,$2,$3,$4)', [registerId, f.org, branchId, registerId]);
    await pool.query(`INSERT INTO devices(id,organization_id,branch_id,authorized_by_user_id,authorized_at,status,public_key)
      VALUES ($1,$2,$3,$4,now(),'ACTIVE',$5)`, [deviceId, f.org, branchId, users.OWNER, devicePem]);
    await pool.query(`INSERT INTO cash_sessions(id,organization_id,branch_id,cash_register_id,owner_user_id,device_id,origin,status,opening_cash,expected_cash,currency_code)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'10.00','10.00','ARS')`, [id, f.org, branchId, registerId, users[role], deviceId,
      state === 'OPEN' ? 'ONLINE' : 'OFFLINE', state]);
    return { id, deviceId, registerId, branchId, owner: role };
  }

  function signedCheckpoint(f: Fixture, session: Session, actor: Role) {
    const checkpoint = { version: 1, organizationId: f.org, deviceId: session.deviceId, actorUserId: users[actor],
      sessionId: session.id, sequence: '0', headHash: '0'.repeat(64), sessionSequence: '0', creationFrozen: true, pending: 0 };
    return { checkpoint, signature: sign('sha256', Buffer.from(JSON.stringify(checkpoint)), { key: deviceKey.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64') };
  }

  async function beginClose(f: Fixture, session: Session, actor: Role) {
    const attempt = await setup(actor, f, { method: 'POST', path: 'cash-sessions/begin-close', body: signedCheckpoint(f, session, actor) });
    return { cashSessionId: session.id, deviceId: session.deviceId, closeAttemptId: String(attempt.closeAttemptId) };
  }

  async function readyToClose(f: Fixture, session: Session, actor: Role) {
    const closing = await beginClose(f, session, actor);
    await setup(actor, f, { method: 'POST', path: 'cash-sessions/final-sync', body: closing });
    return closing;
  }

  async function quote(f: Fixture, branchId: string) {
    const quoted = await setup('OWNER', f, { method: 'POST', path: 'sales/quote', body: { branchId, lines: [{ itemId: f.item, quantity: '1' }] } });
    return String(quoted.quoteFingerprint);
  }

  async function confirmedSale(f: Fixture, branchId: string, payments: object[], extra: object = {}) {
    const session = await openSession(f, branchId, 'OWNER'), id = randomUUID();
    await setup('OWNER', f, { method: 'POST', path: 'sales', body: { branchId, cashSessionId: session.id, deviceId: session.deviceId,
      clientOperationId: id, lines: [{ itemId: f.item, quantity: '1' }], quoteFingerprint: await quote(f, branchId), payments, ...extra } });
    return id;
  }

  async function customerDebt(f: Fixture, branchId: string) {
    await setup('OWNER', f, { method: 'PATCH', path: `customers/${f.customer}/account/limit`, version: 1, body: { creditLimit: '100.00' } });
    await confirmedSale(f, branchId, [], { customerId: f.customer, onAccount: true });
  }

  async function posDevice(f: Fixture, branchId: string) {
    const device = await setup('OWNER', f, { method: 'POST', path: 'devices/authorize-pos', body: { branchId, publicKey: devicePem } });
    return String(device.id);
  }

  async function bootstrapGrant(f: Fixture, branchId: string, actor: Role) {
    const deviceId = await posDevice(f, branchId);
    const bootstrap = await setup(actor, f, { method: 'POST', path: 'offline/bootstrap', body: { deviceId, branchId } });
    const payload = String(bootstrap.payload);
    const proofInput = { grantId: String((JSON.parse(payload) as { grantId: string }).grantId),
      bootstrapHash: createHash('sha256').update(payload).digest('hex'), deviceSequence: '0', headHash: null };
    const proof = sign('sha256', Buffer.from(offlineGrantProofPayload(proofInput)), { key: deviceKey.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64');
    return { deviceId, proofInput: { ...proofInput, proof } };
  }

  async function extraMember(f: Fixture, branchId: string) {
    const user = randomUUID(), membership = randomUUID();
    await pool.query("INSERT INTO users(id,email_normalized,password_hash,password_hash_version) VALUES ($1,$2,'$argon2id$v=19$fixture',1)", [user, `${user}@command-matrix.example`]);
    await pool.query("INSERT INTO memberships(id,organization_id,user_id,role) VALUES ($1,$2,$3,'EMPLOYEE')", [membership, f.org, user]);
    await pool.query('INSERT INTO membership_branches(organization_id,membership_id,branch_id) VALUES ($1,$2,$3)', [f.org, membership, branchId]);
    return membership;
  }

  async function invitation(f: Fixture, branchId: string) {
    const created = await setup('OWNER', f, { method: 'POST', path: 'users/invitations', body: { email: `${randomUUID()}@command-matrix.example`, role: 'EMPLOYEE', branchIds: [branchId] } });
    return String(created.invitationId);
  }

  async function newItem(f: Fixture) {
    const id = randomUUID();
    await pool.query("INSERT INTO catalog_items(id,organization_id,name,type,base_unit,price,price_version,track_inventory) VALUES ($1,$2,$3,'PRODUCT','UNIT','5.00',1,true)", [id, f.org, `Item ${id}`]);
    return id;
  }

  async function newCategory(f: Fixture, table: 'catalog_categories' | 'expense_categories') {
    const id = randomUUID();
    await pool.query(`INSERT INTO ${table}(id,organization_id,name) VALUES ($1,$2,$3)`, [id, f.org, `Category ${id}`]);
    return id;
  }

  async function organizationVersion(f: Fixture) {
    return Number((await pool.query<{ version: string }>('SELECT version::text FROM organizations WHERE id=$1', [f.org])).rows[0]?.version);
  }

  const reports = [
    { dataset: 'sales', allowed: pos }, { dataset: 'cash', allowed: pos },
    { dataset: 'inventory', allowed: stock }, { dataset: 'inventory-movements', allowed: stock },
    { dataset: 'purchases', allowed: managers }, { dataset: 'expenses', allowed: managers },
  ] as const;

  const rows: readonly Row[] = [
    // Branches and cash registers (RF-22, RF-27–RF-30).
    { route: 'POST /api/v1/branches', rf: 'RF-22/RF-27', allowed: owner, deny: 'BRANCH_MANAGEMENT_FORBIDDEN',
      build: () => Promise.resolve({ method: 'POST', path: 'branches', body: { name: `Branch ${randomUUID()}` } }) },
    { route: 'POST /api/v1/branches/:branchId/deactivate', rf: 'RF-22/RF-28', allowed: owner, deny: 'BRANCH_DEACTIVATION_FORBIDDEN',
      build: (f, _actor, target) => Promise.resolve({ method: 'POST', path: `branches/${target === 'assigned' ? f.second : f.outside}/deactivate`, version: 1 }) },
    { route: 'POST /api/v1/branches/:branchId/cash-registers', rf: 'RF-30', allowed: managers, deny: 'CASH_REGISTER_MANAGEMENT_FORBIDDEN',
      scope: 'CASH_REGISTER_BRANCH_FORBIDDEN', inactive: { status: 404, code: 'CASH_REGISTER_BRANCH_NOT_AVAILABLE' },
      build: (f, _actor, target) => Promise.resolve({ method: 'POST', path: `branches/${branchOf(f, target)}/cash-registers`, body: { name: `Register ${randomUUID()}` } }) },
    { route: 'PATCH /api/v1/branches/:branchId/cash-registers/:cashRegisterId', rf: 'RF-30', allowed: managers, deny: 'CASH_REGISTER_MANAGEMENT_FORBIDDEN',
      scope: 'CASH_REGISTER_BRANCH_FORBIDDEN', inactive: { status: 404, code: 'CASH_REGISTER_BRANCH_NOT_AVAILABLE' },
      build: async (f, _actor, target) => {
        const id = randomUUID(), branchId = branchOf(f, target);
        await pool.query('INSERT INTO cash_registers(id,organization_id,branch_id,name) VALUES ($1,$2,$3,$4)', [id, f.org, branchId, id]);
        return { method: 'PATCH', path: `branches/${branchId}/cash-registers/${id}`, version: 1, body: { name: `Renamed ${id}` } };
      } },
    { route: 'PATCH /api/v1/branches/:branchId/cash-registers/:cashRegisterId/deactivate', rf: 'RF-30', allowed: managers, deny: 'CASH_REGISTER_MANAGEMENT_FORBIDDEN',
      scope: 'CASH_REGISTER_BRANCH_FORBIDDEN', inactive: { status: 404, code: 'CASH_REGISTER_BRANCH_NOT_AVAILABLE' },
      build: async (f, _actor, target) => {
        const id = randomUUID(), branchId = branchOf(f, target);
        await pool.query('INSERT INTO cash_registers(id,organization_id,branch_id,name) VALUES ($1,$2,$3,$4)', [id, f.org, branchId, id]);
        return { method: 'PATCH', path: `branches/${branchId}/cash-registers/${id}/deactivate`, version: 1 };
      } },

    // Cash sessions (RF-93–RF-95, RF-125, RF-200, RF-236, RF-241). CASHIER operates only its own session.
    { route: 'POST /api/v1/cash-sessions/open', rf: 'RF-93/RF-94/RF-95', allowed: pos, deny: 'CASH_OPENING_FORBIDDEN', scope: 'CASH_OPENING_FORBIDDEN',
      inactive: { status: 409, code: 'CASH_OPENING_REGISTER_NOT_AVAILABLE' },
      build: async (f, _actor, target) => {
        const branchId = branchOf(f, target), registerId = randomUUID(), deviceId = randomUUID();
        await pool.query('INSERT INTO cash_registers(id,organization_id,branch_id,name) VALUES ($1,$2,$3,$4)', [registerId, f.org, branchId, registerId]);
        await pool.query(`INSERT INTO devices(id,organization_id,branch_id,authorized_by_user_id,authorized_at,status,public_key)
          VALUES ($1,$2,$3,$4,now(),'ACTIVE',$5)`, [deviceId, f.org, branchId, users.OWNER, devicePem]);
        return { method: 'POST', path: 'cash-sessions/open', body: { branchId, cashRegisterId: registerId, deviceId, openingCash: '1.00' } };
      } },
    ...(['manual-deposits', 'manual-withdrawals'] as const).map((command): Row => ({
      route: `POST /api/v1/cash-sessions/${command}`, rf: 'RF-93/RF-94/RF-95', allowed: pos, deny: 'CASH_SESSION_ACTOR_FORBIDDEN',
      scope: 'CASH_SESSION_ACTOR_FORBIDDEN', inactive: { status: 409, code: 'CASH_SESSION_BRANCH_INACTIVE' },
      build: async (f, actor, target) => {
        const session = await openSession(f, branchOf(f, target), operator(actor));
        return { method: 'POST', path: `cash-sessions/${command}`, body: { cashSessionId: session.id, deviceId: session.deviceId, amount: '1.00', reason: 'Matrix' } };
      } })),
    { route: 'POST /api/v1/cash-sessions/begin-close', rf: 'RF-93/RF-94/RF-95', allowed: pos, deny: 'CASH_SESSION_ACTOR_FORBIDDEN', scope: 'CASH_SESSION_ACTOR_FORBIDDEN',
      build: async (f, actor, target) => {
        const session = await openSession(f, branchOf(f, target), operator(actor));
        return { method: 'POST', path: 'cash-sessions/begin-close', body: signedCheckpoint(f, session, actor) };
      } },
    { route: 'POST /api/v1/cash-sessions/final-sync', rf: 'RF-93/RF-94/RF-95', allowed: pos, deny: 'CASH_SESSION_ACTOR_FORBIDDEN', scope: 'CASH_SESSION_ACTOR_FORBIDDEN',
      build: async (f, actor, target) => {
        const session = await openSession(f, branchOf(f, target), operator(actor));
        return { method: 'POST', path: 'cash-sessions/final-sync', body: await beginClose(f, session, 'OWNER') };
      } },
    { route: 'POST /api/v1/cash-sessions/close', rf: 'RF-93/RF-94/RF-95', allowed: pos, deny: 'CASH_SESSION_ACTOR_FORBIDDEN', scope: 'CASH_SESSION_ACTOR_FORBIDDEN',
      build: async (f, actor, target) => {
        const session = await openSession(f, branchOf(f, target), operator(actor));
        const closing = await readyToClose(f, session, 'OWNER');
        return { method: 'POST', path: 'cash-sessions/close', body: { ...closing, expectedCash: '10.00', countedCash: '10.00', reason: '' } };
      } },
    { route: 'POST /api/v1/cash-sessions/abort-close', rf: 'RF-93/RF-94/RF-95', allowed: pos, deny: 'CASH_SESSION_ACTOR_FORBIDDEN', scope: 'CASH_SESSION_ACTOR_FORBIDDEN',
      build: async (f, actor, target) => {
        const session = await openSession(f, branchOf(f, target), operator(actor));
        return { method: 'POST', path: 'cash-sessions/abort-close', body: await beginClose(f, session, 'OWNER') };
      } },
    { route: 'POST /api/v1/cash-sessions/reconcile', rf: 'RF-125/RF-158', allowed: managers, deny: 'CASH_SESSION_ACTOR_FORBIDDEN', scope: 'CASH_SESSION_ACTOR_FORBIDDEN',
      build: async (f, actor, target) => {
        const session = await openSession(f, branchOf(f, target), operator(actor), 'CONFLICTED');
        return { method: 'POST', path: 'cash-sessions/reconcile', body: { ...signedCheckpoint(f, session, actor), countedCash: '10.00', reason: 'Conciliación' } };
      } },
    { route: 'POST /api/v1/cash-sessions/review-difference', rf: 'RF-200/RF-201', allowed: managers, deny: 'CASH_SESSION_ACTOR_FORBIDDEN', scope: 'CASH_SESSION_ACTOR_FORBIDDEN',
      build: async (f, _actor, target) => {
        // The CASHIER closes its own session, so OWNER/ADMIN review someone else's difference (RF-201).
        const branchId = branchOf(f, target), member = f.members.CASHIER;
        if (target === 'outside') await pool.query('INSERT INTO membership_branches(organization_id,membership_id,branch_id) VALUES ($1,$2,$3)', [f.org, member, branchId]);
        const session = await openSession(f, branchId, 'CASHIER');
        const closing = await readyToClose(f, session, 'CASHIER');
        await setup('CASHIER', f, { method: 'POST', path: 'cash-sessions/close', body: { ...closing, expectedCash: '10.00', countedCash: '11.00', reason: 'Sobrante' } });
        await pool.query('DELETE FROM membership_branches WHERE membership_id=$1 AND branch_id=$2', [member, f.outside]);
        const review = (await pool.query<{ id: string }>('SELECT id FROM cash_difference_reviews WHERE organization_id=$1 AND cash_session_id=$2', [f.org, session.id])).rows[0]?.id;
        return { method: 'POST', path: 'cash-sessions/review-difference', body: { reviewId: review, note: 'Revisado' } };
      } },
    { route: 'POST /api/v1/cash-sessions/exceptional-close', rf: 'RF-235/RF-236', allowed: managers, deny: 'CASH_SESSION_ACTOR_FORBIDDEN', scope: 'CASH_SESSION_ACTOR_FORBIDDEN',
      build: async (f, actor, target) => {
        const session = await openSession(f, branchOf(f, target), operator(actor));
        await pool.query("UPDATE devices SET status='UNRECOVERABLE' WHERE id=$1", [session.deviceId]);
        return { method: 'POST', path: 'cash-sessions/exceptional-close', body: { cashSessionId: session.id, confirm: true, reason: 'Dispositivo perdido' } };
      } },
    // A late-recovered operation only exists after offline ingestion; historical-ingestion.integration.test.ts
    // proves the successful review. Here allowed roles must pass authorization and reach the state check.
    { route: 'POST /api/v1/cash-sessions/review-late-data', rf: 'RF-241', allowed: managers, deny: 'CASH_SESSION_ACTOR_FORBIDDEN', scope: 'CASH_SESSION_ACTOR_FORBIDDEN',
      allowedOutcome: { status: 409, code: 'CASH_CLOSE_STATE_INVALID' },
      build: async (f, actor, target) => {
        const session = await openSession(f, branchOf(f, target), operator(actor));
        return { method: 'POST', path: 'cash-sessions/review-late-data', body: { cashSessionId: session.id, throughOperationId: randomUUID(), note: 'Revisado' } };
      } },

    // Catalog master (RF-221, RF-222, RF-49, RF-160).
    { route: 'POST /api/v1/catalog/items', rf: 'RF-221', allowed: managers, deny: 'CATALOG_ITEM_CREATION_FORBIDDEN',
      build: () => Promise.resolve({ method: 'POST', path: 'catalog/items', body: { name: `Item ${randomUUID()}`, type: 'SERVICE' } }) },
    { route: 'PATCH /api/v1/catalog/items/:id', rf: 'RF-221', allowed: managers, deny: 'CATALOG_ITEM_EDIT_FORBIDDEN',
      build: async f => ({ method: 'PATCH', path: `catalog/items/${await newItem(f)}`, version: 1, body: { name: `Edited ${randomUUID()}`, sku: null, barcode: null } }) },
    { route: 'PATCH /api/v1/catalog/items/:id/price', rf: 'RF-49/RF-221', allowed: managers, deny: 'CATALOG_PRICE_FORBIDDEN',
      build: async f => ({ method: 'PATCH', path: `catalog/items/${await newItem(f)}/price`, version: 1, body: { price: '7.00' } }) },
    { route: 'PATCH /api/v1/catalog/items/:itemId/status', rf: 'RF-221', allowed: managers, deny: 'CATALOG_ITEM_LIFECYCLE_FORBIDDEN',
      build: async f => ({ method: 'PATCH', path: `catalog/items/${await newItem(f)}/status`, version: 1, body: { status: 'INACTIVE' } }) },
    { route: 'PATCH /api/v1/catalog/items/:itemId/structure', rf: 'RF-160', allowed: managers, deny: 'CATALOG_ITEM_LIFECYCLE_FORBIDDEN',
      build: async f => ({ method: 'PATCH', path: `catalog/items/${await newItem(f)}/structure`, version: 1, body: { type: 'PRODUCT', trackInventory: true, baseUnit: 'FRACTIONAL' } }) },
    { route: 'DELETE /api/v1/catalog/items/:itemId', rf: 'RF-221', allowed: managers, deny: 'CATALOG_ITEM_LIFECYCLE_FORBIDDEN',
      build: async f => ({ method: 'DELETE', path: `catalog/items/${await newItem(f)}`, version: 1 }) },
    { route: 'POST /api/v1/catalog/categories', rf: 'RF-221', allowed: managers, deny: 'CATALOG_CATEGORY_MANAGEMENT_FORBIDDEN',
      build: () => Promise.resolve({ method: 'POST', path: 'catalog/categories', body: { name: `Category ${randomUUID()}` } }) },
    { route: 'PATCH /api/v1/catalog/categories/:categoryId', rf: 'RF-221', allowed: managers, deny: 'CATALOG_CATEGORY_MANAGEMENT_FORBIDDEN',
      build: async f => ({ method: 'PATCH', path: `catalog/categories/${await newCategory(f, 'catalog_categories')}`, version: 1, body: { name: `Renamed ${randomUUID()}` } }) },
    { route: 'PATCH /api/v1/catalog/categories/:categoryId/status', rf: 'RF-221', allowed: managers, deny: 'CATALOG_CATEGORY_MANAGEMENT_FORBIDDEN',
      build: async f => ({ method: 'PATCH', path: `catalog/categories/${await newCategory(f, 'catalog_categories')}/status`, version: 1, body: { status: 'INACTIVE' } }) },
    { route: 'DELETE /api/v1/catalog/categories/:categoryId', rf: 'RF-221', allowed: managers, deny: 'CATALOG_CATEGORY_MANAGEMENT_FORBIDDEN',
      build: async f => ({ method: 'DELETE', path: `catalog/categories/${await newCategory(f, 'catalog_categories')}`, version: 1 }) },

    // Customers and current accounts (RF-211–RF-213, RF-197).
    { route: 'POST /api/v1/customers', rf: 'RF-211/RF-212/RF-213', allowed: pos, deny: 'CUSTOMER_ACCESS_FORBIDDEN',
      build: () => Promise.resolve({ method: 'POST', path: 'customers', body: { name: `Customer ${randomUUID()}` } }) },
    { route: 'PATCH /api/v1/customers/:customerId', rf: 'RF-211/RF-212/RF-213', allowed: pos, deny: 'CUSTOMER_ACCESS_FORBIDDEN',
      build: f => Promise.resolve({ method: 'PATCH', path: `customers/${f.customer}`, version: 1, body: { notes: 'Matrix' } }) },
    { route: 'PATCH /api/v1/customers/:customerId/status', rf: 'RF-211/RF-212', allowed: managers, deny: 'CUSTOMER_STATUS_CHANGE_FORBIDDEN',
      build: f => Promise.resolve({ method: 'PATCH', path: `customers/${f.customer}/status`, version: 1, body: { status: 'INACTIVE' } }) },
    { route: 'DELETE /api/v1/customers/:customerId', rf: 'RF-211/RF-212', allowed: managers, deny: 'CUSTOMER_ACCESS_FORBIDDEN',
      build: f => Promise.resolve({ method: 'DELETE', path: `customers/${f.customer}`, version: 1 }) },
    { route: 'PATCH /api/v1/customers/:customerId/account/limit', rf: 'RF-211/RF-212', allowed: managers, deny: 'CUSTOMER_ACCOUNT_FORBIDDEN',
      build: f => Promise.resolve({ method: 'PATCH', path: `customers/${f.customer}/account/limit`, version: 1, body: { creditLimit: '50.00' } }) },
    { route: 'POST /api/v1/customers/:customerId/account/collections', rf: 'RF-24/RF-197', allowed: pos, deny: 'CUSTOMER_ACCOUNT_FORBIDDEN',
      scope: 'CASH_SESSION_ACTOR_FORBIDDEN', inactive: { status: 409, code: 'CASH_SESSION_BRANCH_INACTIVE' },
      build: async (f, actor, target) => {
        const branchId = branchOf(f, target);
        await customerDebt(f, branchId);
        const session = await openSession(f, branchId, operator(actor));
        return { method: 'POST', path: `customers/${f.customer}/account/collections`, body: { cashSessionId: session.id, deviceId: session.deviceId, amount: '1.00', method: 'CASH' } };
      } },
    { route: 'POST /api/v1/customers/:customerId/account/collections/:entryId/reverse', rf: 'RF-211/RF-212', allowed: managers, deny: 'CUSTOMER_ACCOUNT_FORBIDDEN',
      scope: 'CASH_SESSION_ACTOR_FORBIDDEN', inactive: { status: 409, code: 'CASH_SESSION_BRANCH_INACTIVE' },
      build: async (f, actor, target) => {
        const branchId = branchOf(f, target);
        await customerDebt(f, branchId);
        const session = await openSession(f, branchId, operator(actor));
        const collected = await setup('OWNER', f, { method: 'POST', path: `customers/${f.customer}/account/collections`,
          body: { cashSessionId: session.id, deviceId: session.deviceId, amount: '1.00', method: 'TRANSFER' } });
        return { method: 'POST', path: `customers/${f.customer}/account/collections/${String(collected.id)}/reverse`, body: { cashSessionId: session.id, deviceId: session.deviceId, reason: 'Error' } };
      } },

    // Expenses (RF-207–RF-210, RF-261).
    { route: 'POST /api/v1/expense-categories', rf: 'RF-21', allowed: managers, deny: 'EXPENSE_CATEGORY_MANAGEMENT_FORBIDDEN',
      build: () => Promise.resolve({ method: 'POST', path: 'expense-categories', body: { name: `Expense ${randomUUID()}` } }) },
    { route: 'PATCH /api/v1/expense-categories/:id/status', rf: 'RF-21', allowed: managers, deny: 'EXPENSE_CATEGORY_MANAGEMENT_FORBIDDEN',
      build: async f => ({ method: 'PATCH', path: `expense-categories/${await newCategory(f, 'expense_categories')}/status`, version: 1, body: { status: 'INACTIVE' } }) },
    { route: 'DELETE /api/v1/expense-categories/:id', rf: 'RF-21', allowed: managers, deny: 'EXPENSE_CATEGORY_MANAGEMENT_FORBIDDEN',
      build: async f => ({ method: 'DELETE', path: `expense-categories/${await newCategory(f, 'expense_categories')}`, version: 1 }) },
    { route: 'POST /api/v1/expenses', rf: 'RF-207–RF-210', allowed: pos, deny: 'EXPENSE_FORBIDDEN', scope: 'EXPENSE_FORBIDDEN',
      inactive: { status: 403, code: 'EXPENSE_FORBIDDEN' },
      build: async (f, actor, target) => {
        const branchId = branchOf(f, target), session = await openSession(f, branchId, operator(actor));
        return { method: 'POST', path: 'expenses', body: { branchId, categoryId: f.expenseCategory, concept: 'Matrix', amount: '1.00', method: 'CASH', cashSessionId: session.id, deviceId: session.deviceId } };
      } },
    { route: 'POST /api/v1/expenses/:id/cancellations', rf: 'RF-261', allowed: managers, deny: 'EXPENSE_CANCELLATION_FORBIDDEN', scope: 'EXPENSE_CANCELLATION_FORBIDDEN',
      inactive: { status: 403, code: 'EXPENSE_CANCELLATION_FORBIDDEN' },
      build: async (f, _actor, target) => {
        const expense = await setup('OWNER', f, { method: 'POST', path: 'expenses', body: { branchId: branchOf(f, target), categoryId: f.expenseCategory, concept: 'Matrix', amount: '1.00', method: 'TRANSFER' } });
        return { method: 'POST', path: `expenses/${String(expense.id)}/cancellations`, body: { reason: 'Error de carga' } };
      } },

    // Inventory (RF-64, RF-190–RF-193, RF-227, RF-299).
    { route: 'POST /api/v1/inventory/adjustments', rf: 'RF-190/RF-191/RF-193', allowed: stock, deny: 'INVENTORY_ADJUSTMENT_FORBIDDEN', scope: 'INVENTORY_ADJUSTMENT_FORBIDDEN',
      inactive: { status: 403, code: 'INVENTORY_ADJUSTMENT_FORBIDDEN' },
      build: (f, _actor, target) => Promise.resolve({ method: 'POST', path: 'inventory/adjustments', body: { branchId: branchOf(f, target), itemId: f.item, direction: 'DECREASE', quantity: '1.000', reason: 'ROTURA' } }) },
    { route: 'POST /api/v1/inventory/adjustments/:id/compensations', rf: 'RF-63/RF-190', allowed: stock, deny: 'INVENTORY_ADJUSTMENT_FORBIDDEN', scope: 'INVENTORY_ADJUSTMENT_FORBIDDEN',
      inactive: { status: 403, code: 'INVENTORY_ADJUSTMENT_FORBIDDEN' },
      build: async (f, _actor, target) => {
        const adjustment = await setup('OWNER', f, { method: 'POST', path: 'inventory/adjustments', body: { branchId: branchOf(f, target), itemId: f.item, direction: 'INCREASE', quantity: '1.000', reason: 'CORRECCION' } });
        return { method: 'POST', path: `inventory/adjustments/${String(adjustment.id)}/compensations`, body: { observation: null } };
      } },
    { route: 'PUT /api/v1/inventory/stocks/:branchId/:itemId/threshold', rf: 'RF-227', allowed: stock, deny: 'INVENTORY_ADJUSTMENT_FORBIDDEN', scope: 'INVENTORY_ADJUSTMENT_FORBIDDEN',
      inactive: { status: 403, code: 'INVENTORY_ADJUSTMENT_FORBIDDEN' },
      build: (f, _actor, target) => Promise.resolve({ method: 'PUT', path: `inventory/stocks/${branchOf(f, target)}/${f.item}/threshold`, body: { minimum: '1.000' } }) },
    { route: 'POST /api/v1/inventory/transfers', rf: 'RF-64', allowed: stock, deny: 'INVENTORY_ADJUSTMENT_FORBIDDEN', scope: 'INVENTORY_ADJUSTMENT_FORBIDDEN',
      inactive: { status: 403, code: 'INVENTORY_ADJUSTMENT_FORBIDDEN' },
      build: (f, _actor, target) => Promise.resolve({ method: 'POST', path: 'inventory/transfers', body: { originBranchId: f.branch, destinationBranchId: target === 'assigned' ? f.second : f.outside, lines: [{ itemId: f.item, quantity: '1' }] } }) },
    { route: 'POST /api/v1/inventory/transfers/:id/compensations', rf: 'RF-64/RF-67', allowed: stock, deny: 'INVENTORY_ADJUSTMENT_FORBIDDEN', scope: 'INVENTORY_ADJUSTMENT_FORBIDDEN',
      inactive: { status: 403, code: 'INVENTORY_ADJUSTMENT_FORBIDDEN' },
      build: async (f, _actor, target) => {
        const transfer = await setup('OWNER', f, { method: 'POST', path: 'inventory/transfers', body: { originBranchId: f.branch, destinationBranchId: target === 'assigned' ? f.second : f.outside, lines: [{ itemId: f.item, quantity: '1' }] } });
        return { method: 'POST', path: `inventory/transfers/${String(transfer.id)}/compensations` };
      } },
    { route: 'POST /api/v1/inventory/incidents/:id/resolve', rf: 'RF-299/RF-301', allowed: managers, deny: 'INVENTORY_ADJUSTMENT_FORBIDDEN', scope: 'INVENTORY_ADJUSTMENT_FORBIDDEN',
      build: async (f, _actor, target) => {
        const id = randomUUID();
        await pool.query("INSERT INTO inventory_incidents(id,organization_id,branch_id,item_id,status,max_shortfall) VALUES ($1,$2,$3,$4,'PENDING_REVIEW','1.000')", [id, f.org, branchOf(f, target), f.item]);
        return { method: 'POST', path: `inventory/incidents/${id}/resolve`, body: { note: 'Stock corregido' } };
      } },

    // Devices and offline preparation (RF-116, RF-127, D01 barriers).
    { route: 'POST /api/v1/devices/authorize-pos', rf: 'RF-127', allowed: managers, deny: 'DEVICE_AUTHORIZATION_FORBIDDEN', scope: 'DEVICE_BRANCH_FORBIDDEN',
      inactive: { status: 409, code: 'DEVICE_BRANCH_NOT_AVAILABLE' },
      build: (f, _actor, target) => Promise.resolve({ method: 'POST', path: 'devices/authorize-pos', body: { branchId: branchOf(f, target), publicKey: devicePem } }) },
    { route: 'POST /api/v1/offline/bootstrap', rf: 'RF-116', allowed: pos, deny: 'OFFLINE_BOOTSTRAP_FORBIDDEN', scope: 'OFFLINE_BOOTSTRAP_FORBIDDEN',
      inactive: { status: 403, code: 'OFFLINE_BOOTSTRAP_FORBIDDEN' },
      build: async (f, _actor, target) => {
        const branchId = branchOf(f, target);
        return { method: 'POST', path: 'offline/bootstrap', body: { deviceId: await posDevice(f, branchId), branchId } };
      } },
    { route: 'POST /api/v1/offline/authorize', rf: 'RF-116', allowed: pos, deny: 'OFFLINE_BOOTSTRAP_FORBIDDEN', scope: 'OFFLINE_BOOTSTRAP_FORBIDDEN',
      inactive: { status: 403, code: 'OFFLINE_BOOTSTRAP_FORBIDDEN' },
      // The actor's own grant is issued while it was eligible; role or scope is withdrawn before authorize.
      build: async (f, actor, target) => {
        const branchId = branchOf(f, target), member = f.members[actor];
        if (!cashCapable.has(actor)) await pool.query("UPDATE memberships SET role='CASHIER' WHERE id=$1", [member]);
        if (target === 'outside' && actor !== 'OWNER') await pool.query('INSERT INTO membership_branches(organization_id,membership_id,branch_id) VALUES ($1,$2,$3)', [f.org, member, branchId]);
        const grant = await bootstrapGrant(f, branchId, actor);
        await pool.query('UPDATE memberships SET role=$2 WHERE id=$1', [member, actor]);
        await pool.query('DELETE FROM membership_branches WHERE membership_id=$1 AND branch_id=$2', [member, f.outside]);
        return { method: 'POST', path: 'offline/authorize', body: grant.proofInput };
      } },
    { route: 'POST /api/v1/offline/configuration-barriers', rf: 'RF-21 (D01)', allowed: managers, deny: 'CONFIGURATION_BARRIER_FORBIDDEN',
      build: () => Promise.resolve({ method: 'POST', path: 'offline/configuration-barriers' }) },
    { route: 'POST /api/v1/offline/configuration-barriers/:id/checkpoints', rf: 'RF-21 (D01)', allowed: managers, deny: 'CONFIGURATION_BARRIER_FORBIDDEN',
      build: async f => {
        const grant = await bootstrapGrant(f, f.branch, 'OWNER');
        await setup('OWNER', f, { method: 'POST', path: 'offline/authorize', body: grant.proofInput });
        const barrier = await setup('OWNER', f, { method: 'POST', path: 'offline/configuration-barriers' });
        const grants = await request(app.getHttpServer()).get(`/api/v1/offline/configuration-barriers/${String(barrier.id)}/grants?deviceId=${grant.deviceId}`)
          .set('Cookie', sessions.OWNER.cookie).set('X-Organization-Id', f.org).expect(200);
        const pending = (grants.body as { id: string }[])[0];
        if (!pending) throw new Error('setup: barrier without pending grant');
        const payload = JSON.stringify({ organizationId: f.org, barrierId: barrier.id, grantId: pending.id, epoch: barrier.epoch, sequence: 0, headHash: '0'.repeat(64), creationFrozen: true });
        return { method: 'POST', path: `offline/configuration-barriers/${String(barrier.id)}/checkpoints`, body: { grantId: pending.id, sequence: 0, headHash: '0'.repeat(64),
          signature: sign('sha256', Buffer.from(payload), { key: deviceKey.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64') } };
      } },
    { route: 'POST /api/v1/offline/configuration-barriers/:id/complete', rf: 'RF-21 (D01)', allowed: managers, deny: 'CONFIGURATION_BARRIER_FORBIDDEN',
      build: async f => {
        const barrier = await setup('OWNER', f, { method: 'POST', path: 'offline/configuration-barriers' });
        return { method: 'POST', path: `offline/configuration-barriers/${String(barrier.id)}/complete` };
      } },

    // Organization settings (RF-07–RF-09, RF-113).
    { route: 'PATCH /api/v1/organizations/payment-methods/:method', rf: 'RF-113', allowed: managers, deny: 'PAYMENT_METHOD_SETTINGS_FORBIDDEN',
      build: () => Promise.resolve({ method: 'PATCH', path: 'organizations/payment-methods/QR', body: { enabled: true } }) },
    { route: 'PATCH /api/v1/organizations/currency', rf: 'RF-07', allowed: owner, deny: 'CURRENCY_CHANGE_FORBIDDEN',
      build: async f => ({ method: 'PATCH', path: 'organizations/currency', version: await organizationVersion(f), body: { targetCurrency: 'USD' } }) },
    { route: 'PATCH /api/v1/organizations/timezone', rf: 'RF-09', allowed: owner, deny: 'ORGANIZATION_TIMEZONE_FORBIDDEN',
      build: async f => ({ method: 'PATCH', path: 'organizations/timezone', version: await organizationVersion(f), body: { timezone: 'America/Argentina/Buenos_Aires' } }) },
    { route: 'PATCH /api/v1/organizations/profile', rf: 'RF-08', allowed: managers, deny: 'ORGANIZATION_PROFILE_FORBIDDEN',
      build: async f => ({ method: 'PATCH', path: 'organizations/profile', version: await organizationVersion(f), body: { displayName: 'Comercio' } }) },

    // Purchases (RF-103, RF-106, RF-185–RF-188).
    { route: 'POST /api/v1/purchases', rf: 'RF-185–RF-188', allowed: stock, deny: 'PURCHASE_FORBIDDEN', scope: 'PURCHASE_FORBIDDEN',
      inactive: { status: 403, code: 'PURCHASE_FORBIDDEN' },
      build: (f, _actor, target) => Promise.resolve({ method: 'POST', path: 'purchases', body: { branchId: branchOf(f, target), supplierId: f.supplier, clientOperationId: randomUUID(),
        lines: [{ itemId: f.item, quantity: '1', unitCost: '1.00' }] } }) },
    { route: 'POST /api/v1/purchases/paid', rf: 'RF-185/RF-186/RF-188', allowed: managers, deny: 'PURCHASE_FORBIDDEN', scope: 'PURCHASE_FORBIDDEN',
      inactive: { status: 403, code: 'PURCHASE_FORBIDDEN' },
      build: (f, _actor, target) => Promise.resolve({ method: 'POST', path: 'purchases/paid', body: { branchId: branchOf(f, target), supplierId: f.supplier, clientOperationId: randomUUID(),
        lines: [{ itemId: f.item, quantity: '1', unitCost: '1.00' }], payment: { method: 'TRANSFER', amount: '1.00' } } }) },
    { route: 'POST /api/v1/purchases/:id/pay', rf: 'RF-103/RF-188', allowed: managers, deny: 'PURCHASE_FORBIDDEN', scope: 'PURCHASE_FORBIDDEN',
      inactive: { status: 403, code: 'PURCHASE_FORBIDDEN' },
      build: async (f, _actor, target) => {
        const purchase = await setup('OWNER', f, { method: 'POST', path: 'purchases', body: { branchId: branchOf(f, target), supplierId: f.supplier, clientOperationId: randomUUID(), lines: [{ itemId: f.item, quantity: '1', unitCost: '1.00' }] } });
        return { method: 'POST', path: `purchases/${String(purchase.id)}/pay`, body: { method: 'TRANSFER', amount: '1.00' } };
      } },
    { route: 'POST /api/v1/purchases/:id/cancel', rf: 'RF-106/RF-188', allowed: managers, deny: 'PURCHASE_FORBIDDEN', scope: 'PURCHASE_FORBIDDEN',
      inactive: { status: 403, code: 'PURCHASE_FORBIDDEN' },
      build: async (f, _actor, target) => {
        const purchase = await setup('OWNER', f, { method: 'POST', path: 'purchases', body: { branchId: branchOf(f, target), supplierId: f.supplier, clientOperationId: randomUUID(), lines: [{ itemId: f.item, quantity: '1', unitCost: '1.00' }] } });
        return { method: 'POST', path: `purchases/${String(purchase.id)}/cancel`, body: { reason: 'Error de carga' } };
      } },

    // Reports (RF-148–RF-150): queued exports per dataset.
    ...reports.map(({ dataset, allowed }): Row => ({
      route: 'POST /api/v1/reports/:dataset/exports', label: dataset, rf: 'RF-148–RF-150', allowed, deny: 'REPORT_ACCESS_FORBIDDEN', scope: 'REPORT_BRANCH_FORBIDDEN',
      build: (f, _actor, target) => Promise.resolve({ method: 'POST', path: `reports/${dataset}/exports`, body: { branchId: branchOf(f, target) } }) })),

    // Sales (RF-26, RF-74, RF-194–RF-197).
    { route: 'POST /api/v1/sales/quote', rf: 'RF-21/RF-197', allowed: pos, deny: 'SALE_QUOTE_FORBIDDEN', scope: 'SALE_QUOTE_FORBIDDEN',
      inactive: { status: 400, code: 'SALE_BRANCH_NOT_FOUND' },
      build: (f, _actor, target) => Promise.resolve({ method: 'POST', path: 'sales/quote', body: { branchId: branchOf(f, target), lines: [{ itemId: f.item, quantity: '1' }] } }) },
    { route: 'POST /api/v1/sales', rf: 'RF-74/RF-194–RF-197', allowed: pos, deny: 'CASH_SESSION_ACTOR_FORBIDDEN', scope: 'CASH_SESSION_ACTOR_FORBIDDEN',
      inactive: { status: 400, code: 'SALE_BRANCH_NOT_FOUND' },
      build: async (f, actor, target) => {
        const branchId = branchOf(f, target), session = await openSession(f, branchId, operator(actor));
        return { method: 'POST', path: 'sales', body: { branchId, cashSessionId: session.id, deviceId: session.deviceId, clientOperationId: randomUUID(),
          lines: [{ itemId: f.item, quantity: '1' }], quoteFingerprint: await quote(f, branchId), payments: [{ method: 'CASH', appliedAmount: '10.00', receivedAmount: '10.00' }] } };
      } },
    { route: 'POST /api/v1/sales/:id/cancel', rf: 'RF-26/RF-84', allowed: managers, deny: 'SALE_CANCELLATION_FORBIDDEN', scope: 'SALE_CANCELLATION_FORBIDDEN',
      inactive: { status: 403, code: 'SALE_CANCELLATION_FORBIDDEN' },
      build: async (f, _actor, target) => {
        const sale = await confirmedSale(f, branchOf(f, target), [{ method: 'TRANSFER', appliedAmount: '10.00' }]);
        return { method: 'POST', path: `sales/${sale}/cancel`, body: { reason: 'Error de carga' } };
      } },

    // Suppliers (RF-215–RF-217).
    { route: 'POST /api/v1/suppliers', rf: 'RF-215/RF-217', allowed: managers, deny: 'SUPPLIER_ACCESS_FORBIDDEN',
      build: () => Promise.resolve({ method: 'POST', path: 'suppliers', body: { name: `Supplier ${randomUUID()}` } }) },
    { route: 'PATCH /api/v1/suppliers/:supplierId', rf: 'RF-215/RF-216', allowed: managers, deny: 'SUPPLIER_ACCESS_FORBIDDEN',
      build: f => Promise.resolve({ method: 'PATCH', path: `suppliers/${f.supplier}`, version: 1, body: { notes: 'Matrix' } }) },
    { route: 'PATCH /api/v1/suppliers/:supplierId/status', rf: 'RF-215/RF-216', allowed: managers, deny: 'SUPPLIER_STATUS_CHANGE_FORBIDDEN',
      build: f => Promise.resolve({ method: 'PATCH', path: `suppliers/${f.supplier}/status`, version: 1, body: { status: 'INACTIVE' } }) },
    { route: 'DELETE /api/v1/suppliers/:supplierId', rf: 'RF-215/RF-216', allowed: managers, deny: 'SUPPLIER_ACCESS_FORBIDDEN',
      build: f => Promise.resolve({ method: 'DELETE', path: `suppliers/${f.supplier}`, version: 1 }) },

    // Users (RF-13, RF-17, RF-18, RF-23, RF-180, RF-184).
    { route: 'POST /api/v1/users/invitations', rf: 'RF-13/RF-23', allowed: managers, deny: 'MEMBERSHIP_MANAGEMENT_FORBIDDEN', scope: 'MEMBERSHIP_BRANCH_SCOPE_FORBIDDEN',
      inactive: { status: 400, code: 'MEMBERSHIP_BRANCH_INVALID' },
      build: (f, _actor, target) => Promise.resolve({ method: 'POST', path: 'users/invitations', body: { email: `${randomUUID()}@command-matrix.example`, role: 'EMPLOYEE', branchIds: [branchOf(f, target)] } }) },
    { route: 'DELETE /api/v1/users/invitations/:id', rf: 'RF-17/RF-23', allowed: managers, deny: 'INVITATION_REVOCATION_FORBIDDEN', scope: 'INVITATION_REVOCATION_FORBIDDEN',
      build: async (f, _actor, target) => ({ method: 'DELETE', path: `users/invitations/${await invitation(f, branchOf(f, target))}` }) },
    { route: 'POST /api/v1/users/invitations/:id/resend', rf: 'RF-13/RF-23', allowed: managers, deny: 'INVITATION_RESEND_FORBIDDEN', scope: 'INVITATION_RESEND_FORBIDDEN',
      build: async (f, _actor, target) => ({ method: 'POST', path: `users/invitations/${await invitation(f, branchOf(f, target))}/resend` }) },
    { route: 'PATCH /api/v1/users/memberships/:id/role', rf: 'RF-18/RF-23/RF-184', allowed: managers, deny: 'MEMBERSHIP_MANAGEMENT_FORBIDDEN', scope: 'MEMBERSHIP_BRANCH_SCOPE_FORBIDDEN',
      inactive: { status: 400, code: 'MEMBERSHIP_BRANCH_INVALID' },
      build: async (f, _actor, target) => {
        const branchId = branchOf(f, target);
        return { method: 'PATCH', path: `users/memberships/${await extraMember(f, branchId)}/role`, version: 1, body: { role: 'CASHIER', branchIds: [branchId] } };
      } },
    { route: 'PATCH /api/v1/users/memberships/:id/status', rf: 'RF-23/RF-184', allowed: managers, deny: 'MEMBERSHIP_MANAGEMENT_FORBIDDEN', scope: 'MEMBERSHIP_BRANCH_SCOPE_FORBIDDEN',
      build: async (f, _actor, target) => ({ method: 'PATCH', path: `users/memberships/${await extraMember(f, branchOf(f, target))}/status`, version: 1, body: { status: 'INACTIVE' } }) },
    { route: 'DELETE /api/v1/users/memberships/:id', rf: 'RF-23/RF-184', allowed: managers, deny: 'MEMBERSHIP_MANAGEMENT_FORBIDDEN', scope: 'MEMBERSHIP_BRANCH_SCOPE_FORBIDDEN',
      build: async (f, _actor, target) => ({ method: 'DELETE', path: `users/memberships/${await extraMember(f, branchOf(f, target))}`, version: 1 }) },
  ];

  /** Mutating routes outside this matrix: authenticated without a tenant context, by design. */
  const outsideTenantMatrix = new Set(['POST /api/v1/organizations/:organizationId/select']);

  it('has a row for every protected mutating route the application registers', () => {
    const discovered = discoverRoutes(app).filter(route => !route.isPublic && route.method !== 'GET')
      .map(route => `${route.method} ${route.path}`).filter(route => !outsideTenantMatrix.has(route));
    expect([...new Set(rows.map(row => row.route))].sort()).toEqual([...new Set(discovered)].sort());
  });

  interface Scenario { readonly name: string; readonly actor: Role; readonly target: Target; readonly expected: Outcome | 'success';
    readonly prepare?: (f: Fixture) => Promise<void> }
  function scenarios(row: Row): Scenario[] {
    const list: Scenario[] = roles.map(actor => ({ name: `RF-21 ${actor}`, actor, target: 'assigned',
      expected: row.allowed.includes(actor) ? row.allowedOutcome ?? 'success' : { status: 403, code: row.deny } }));
    if (row.scope) {
      for (const actor of row.allowed) {
        list.push({ name: `RF-22/RF-23 ${actor} outside scope`, actor, target: 'outside',
          expected: actor === 'OWNER' ? row.allowedOutcome ?? 'success' : { status: 403, code: row.scope } });
      }
    }
    const inactive = row.inactive;
    if (inactive) {
      for (const actor of row.allowed) {
        list.push({ name: `RF-29 ${actor} on deactivated branch`, actor, target: 'assigned', expected: inactive,
          prepare: async f => { await pool.query("UPDATE branches SET status='INACTIVE' WHERE id=$1", [f.branch]); } });
      }
    }
    const least = row.allowed.at(-1);
    if (least) {
      list.push({ name: `RF-04/RF-29 ${least} after membership deactivation`, actor: least, target: 'assigned',
        expected: { status: 403, code: 'MEMBERSHIP_INACTIVE' },
        prepare: async f => { await pool.query("UPDATE memberships SET status='INACTIVE',deactivated_at=now() WHERE id=$1", [f.members[least]]); } });
    }
    return list;
  }

  it.each(rows.map(row => ({ ...row, title: `${row.route}${row.label ? ` [${row.label}]` : ''}` })))('$title ($rf)', async row => {
    const failures: string[] = [];
    for (const scenario of scenarios(row)) {
      const f = await fixture();
      const call = await row.build(f, scenario.actor, scenario.target);
      await scenario.prepare?.(f);
      const before = await snapshot(f.org);
      const response = await send(scenario.actor, f, call);
      const body = response.body as { code?: unknown; traceId?: unknown };
      const outcome = `${response.status} ${typeof body.code === 'string' ? body.code : JSON.stringify(response.body).slice(0, 160)}`;
      if (scenario.expected === 'success') {
        if (response.status < 200 || response.status >= 300) failures.push(`${scenario.name}: expected 2xx, got ${outcome}`);
        continue;
      }
      const { status, code } = scenario.expected;
      if (response.status !== status || body.code !== code) failures.push(`${scenario.name}: expected ${status} ${code}, got ${outcome}`);
      else if (!String(response.headers['content-type']).startsWith('application/problem+json') || typeof body.traceId !== 'string') {
        failures.push(`${scenario.name}: ${outcome} is not problem+json with traceId`);
      }
      const after = await snapshot(f.org);
      const changed = Object.keys(before).filter(table => before[table] !== after[table]);
      if (changed.length) failures.push(`${scenario.name}: rejected request changed ${changed.join(', ')}`);
    }
    expect(failures).toEqual([]);
  }, 300_000);
});
