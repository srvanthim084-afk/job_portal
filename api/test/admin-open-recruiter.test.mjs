/* An administrator opening a recruiter's portal gets in, even while the recruiter is still on a temporary password (0187). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestDb, applyTestEnv, makeClient, startMockProvider } from './harness.mjs';

const DB_PORT = 5471;
const API_PORT = 9991;
const MOCK_PORT = 9871;
const CLIENT_CO = 'Zyxqvor Pharmaworks';          // must never reach a candidate

let dbh, server, mock, base, raw, digest, hashPassword;
const ENGINE = { userId: '', role: 'admin', profileId: null };
const ids = {};

async function staff(table, role, id, name, email, extra = {}) {
  const hash = await hashPassword('Staff12345');
  const u = (await raw(`insert into users (email,password_hash,role) values ($1,$2,$3) returning id`,
    [email, hash, role])).rows[0].id;
  const cols = ['id', 'user_id', 'name', 'email', ...Object.keys(extra)];
  const vals = [id, u, name, email, ...Object.values(extra)];
  await raw(`insert into ${table} (${cols.join(',')}) values (${cols.map((_, i) => `$${i + 1}`).join(',')})`, vals);
  const c = makeClient(base);
  await c.get('/api/health');
  const r = await c.post('/api/auth/login', { email, password: 'Staff12345' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  c.userId = u;
  return c;
}

async function candidate(name, email) {
  const c = makeClient(base);
  await c.get('/api/health');
  const r = await c.post('/api/auth/register', {
    name, email, password: 'Viewers123x', phone: '9' + String(Math.floor(1e8 + Math.random() * 9e8)),
    preferredLocation: 'Nellore', expectedCtc: 3, noticePeriod: 'Immediate', preferredWorkModes: ['Work From Office'],
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  c.id = r.body.candidateId;
  return c;
}

const viewRows = async (cand) => (await raw(
  `select viewer_role, job_id, view_count, viewer_first_name from candidate_profile_views
    where candidate_id = $1 order by id`, [cand])).rows;

let R, CL, AD, A, B;

test('boot', async () => {
  dbh = await startTestDb(DB_PORT);
  mock = await startMockProvider(MOCK_PORT);
  applyTestEnv(dbh.url, {
    PUBLIC_ORIGIN: `http://127.0.0.1:${API_PORT}`,
    DISABLE_BACKGROUND_WORK: 'true',
    SMS_API_URL: `http://127.0.0.1:${MOCK_PORT}/sms`,
    EMAIL_API_KEY: 'test-key',
    EMAIL_FROM: 'alerts@teamlink.example',
    EMAIL_API_URL: `http://127.0.0.1:${MOCK_PORT}/email`,
    EMAIL_SMTP_HOST: '', EMAIL_SMTP_USER: '', EMAIL_SMTP_PASS: '',
    EMAILJS_SERVICE_ID: '', EMAILJS_TEMPLATE_ID: '', EMAILJS_PUBLIC_KEY: '', EMAILJS_PRIVATE_KEY: '',
    OUTBOUND_ALLOWLIST: '',
    AI_API_KEY: '',
  });
  raw = (sql, params) => dbh.db.query(sql, params);
  const { createApp } = await import('../src/app.js');
  ({ hashPassword } = await import('../src/auth.js'));
  const app = createApp({ logger: { error() {}, log() {} } });
  await new Promise((r) => { server = app.listen(API_PORT, r); });
  base = `http://127.0.0.1:${API_PORT}`;

  await raw(`insert into companies (id, name) values ('co_pv', $1)`, [CLIENT_CO]);
  R = await staff('recruiters', 'recruiter', 'r_pv', 'Priya Sharma', 'priya.sharma@tl-sink.local', { company_id: 'co_pv' });
  CL = await staff('client_users', 'client', 'c_pv', 'Kiran Clientside', 'kiran.c@tl-sink.local', { company_id: 'co_pv' });
  AD = await staff('admins', 'admin', 'a_pv', 'Anil Admin', 'anil.admin@tl-sink.local');

  for (const [id, title, status] of [['jpv1', 'Medical Coder', 'open'], ['jpv2', 'Hidden Draft Role', 'draft']]) {
    await raw(`insert into jobs (id, title, company_id, recruiter_id, location, status, skills, published_at)
               values ($1,$2,'co_pv','r_pv','Nellore',$3,'{}',now())`, [id, title, status]);
  }
  A = await candidate('Asha Viewed', 'asha.viewed@tl-sink.local');
  B = await candidate('Bala Viewed', 'bala.viewed@tl-sink.local');
  // Both apply, so the recruiter's desk (0031) includes them.
  for (const c of [A, B]) {
    const r = await c.post('/api/applications', { jobId: 'jpv1' });
    assert.ok([200, 201].includes(r.status), JSON.stringify(r.body));
  }
});

test('the admin is not asked for the recruiter password; the recruiter still is', async () => {
  AD = await staff('admins', 'admin', 'ad_ao', 'Admin One', 'admin.ao@example.com');
  R = await staff('recruiters', 'recruiter', 'r_ao', 'Rec One', 'rec.ao@example.com');
  await raw(`update users set must_change_password = true where id = $1`, [R.userId]);

  const mine = await R.get('/api/auth/me');
  assert.equal(mine.body.session.mustChangePassword, true);

  const as = makeClient(base);
  await as.get('/api/health');
  assert.equal((await as.post('/api/auth/login', { email: 'admin.ao@example.com', password: 'Staff12345' })).status, 200);
  const opened = await as.post('/api/staff/recruiters/r_ao/login-as', {});
  assert.equal(opened.status, 200, JSON.stringify(opened.body));

  const me = await as.get('/api/auth/me');
  assert.equal(me.body.session.role, 'recruiter');
  assert.equal(me.body.session.mustChangePassword, false);
  const boot = await as.get('/api/bootstrap');
  assert.equal(boot.status, 200, JSON.stringify(boot.body).slice(0, 300));
  assert.equal(boot.body.session.mustChangePassword, false);

  const flag = await raw(`select must_change_password from users where id = $1`, [R.userId]);
  assert.equal(flag.rows[0].must_change_password, true, 'the recruiter still has to choose their own');
});

