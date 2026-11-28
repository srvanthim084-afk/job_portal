/**
 * College / university search: the Talent Pool's search box and its "College / University" filter find everybody who studied there.
 *   GET /api/candidates?q=<college>        the education ROWS count too (a resume import writes rows, not the one-line column)
 *   GET /api/candidates?college=<names>    rows, the one-line column and the resume text; several names mean any of them
 *   GET /api/candidates/colleges?q=        the names offered while typing, with how many candidates
 *   node --test test/college-search.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestDb, applyTestEnv, makeClient } from './harness.mjs';

const DB_PORT = 5617;
const API_PORT = 9973;
const base = `http://127.0.0.1:${API_PORT}`;
const PW = 'College123test';
let dbh, server, raw, rec;

async function candidate(id, name, extra = {}) {
  await raw(`insert into candidates (id, name, email, phone, education, resume_text) values ($1,$2,$3,$4,$5,$6)`,
    [id, name, `${id}@mailbox-teamlink-tests.in`, `93511${String(Math.abs(id.split('').reduce((a, c) => a * 31 + c.charCodeAt(0), 7)) % 100000).padStart(5, '0')}`, extra.education || null, extra.resume || null]);
}
const names = async (qs) => (await rec.get(`/api/candidates?limit=50&${qs}`)).body.candidates.map((c) => c.name).sort();

test('boot', async () => {
  dbh = await startTestDb(DB_PORT);
  applyTestEnv(dbh.url, {
    PUBLIC_ORIGIN: base, DISABLE_BACKGROUND_WORK: 'true', AI_API_KEY: '',
    EMAIL_API_KEY: '', EMAIL_SMTP_HOST: '', EMAIL_SMTP_USER: '', EMAIL_SMTP_PASS: '',
    EMAILJS_SERVICE_ID: '', EMAILJS_TEMPLATE_ID: '', EMAILJS_PUBLIC_KEY: '', EMAILJS_PRIVATE_KEY: '',
    SMS_API_KEY: '', WHATSAPP_API_KEY: '',
  });
  raw = (sql, params) => dbh.db.query(sql, params);
  await raw(`insert into companies (id, name) values ('co_cs', 'College Co')`);
  const { hashPassword } = await import('../src/auth.js');
  const u = (await raw(`insert into users (email,password_hash,role) values ('rec.cs@tl-sink.local',$1,'recruiter') returning id`, [await hashPassword(PW)])).rows[0].id;
  await raw(`insert into recruiters (id, user_id, name, email, company_id) values ('r_cs',$1,'Rec CS','rec.cs@tl-sink.local','co_cs')`, [u]);
  const { createApp } = await import('../src/app.js');
  const a = createApp({ logger: { error() {}, log() {} } });
  await new Promise((r) => { server = a.listen(API_PORT, r); });
  rec = makeClient(base); await rec.get('/api/health');
  assert.equal((await rec.post('/api/auth/login', { email: 'rec.cs@tl-sink.local', password: PW, role: 'recruiter' })).status, 200);

  await candidate('c_rows', 'Asha Rows');
  await raw(`insert into candidate_education (candidate_id, qualification, institution, sort_order) values ('c_rows','BDS','Osmania Dental College',0)`);
  await candidate('c_line', 'Bala Line', { education: 'MBA, Andhra University' });
  await candidate('c_resume', 'Chitra Resume', { resume: 'Education: B.Tech from JNTU Hyderabad 2019' });
  await candidate('c_other', 'Deepa Other', { education: 'BA, Kakatiya University' });
});

test('the search box finds a college written only on an education row', async () => {
  assert.deepEqual(await names('q=Osmania'), ['Asha Rows']);
  assert.deepEqual(await names('q=dental college'), ['Asha Rows']);
});

test('the College filter finds rows, the one-line column and the resume; several names mean any', async () => {
  assert.deepEqual(await names('college=osmania'), ['Asha Rows']);
  assert.deepEqual(await names('college=Andhra University'), ['Bala Line']);
  assert.deepEqual(await names('college=JNTU'), ['Chitra Resume']);
  assert.deepEqual(await names('college=Osmania,JNTU'), ['Asha Rows', 'Chitra Resume']);
  assert.deepEqual(await names('college=No Such College'), []);
});

test('a typed % is a letter, not "everything"', async () => {
  assert.deepEqual(await names('college=%25'), []);
});

test('the suggestions list the names with how many candidates', async () => {
  const r = await rec.get('/api/candidates/colleges?q=osman');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.colleges, [{ name: 'Osmania Dental College', n: 1 }]);
});

test('close', async () => {
  await new Promise((r) => server.close(r));
  await dbh.close?.();
  setTimeout(() => process.exit(0), 500).unref();
});
