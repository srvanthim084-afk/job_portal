/** A Medical recruiter's Talent Pool holds no Education / Manufacturing people; a BDE and the Admin are unchanged. Made-up people. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestDb, applyTestEnv, makeClient } from './harness.mjs';

const BASE = 'http://127.0.0.1:5706';
let dbh, server, med;
const q = async (sql, args) => (await dbh.db.query(sql, args)).rows;

test('boot', async () => {
  dbh = await startTestDb(5707);
  applyTestEnv(dbh.url, { PUBLIC_ORIGIN: BASE, DISABLE_BACKGROUND_WORK: 'true',
    HR_LOOKUPS_FILE: (await import('node:os')).tmpdir() + '/tl-hr-lookups-' + process.pid + '.json' });
  const { createApp } = await import('../src/app.js');
  await new Promise((r) => { server = createApp({ logger: { error() {}, log() {} } }).listen(5706, r); });
  const { hashPassword } = await import('../src/auth.js');
  await q(`insert into companies (id, name) values ('co_dp', 'Dept Co')`);
  const [u] = await q(`insert into users (email, password_hash, role) values ('med.dp@tl-sink.local', $1, 'recruiter') returning id`,
    [await hashPassword('Test12345pw')]);
  await q(`insert into recruiters (id, user_id, name, email, company_id, department) values
    ('r_med', $1, 'Med', 'med.dp@tl-sink.local', 'co_dp', 'Medical'), ('r_edu', null, 'Edu', 'edu.dp@tl-sink.local', 'co_dp', 'Education')`, [u.id]);
  await q(`insert into candidates (id, name, email, owner_recruiter_id, pool_department) values
    ('c_medpool', 'A', 'a@tl-sink.local', null, 'Medical'), ('c_edupool', 'B', 'b@tl-sink.local', null, 'Education'),
    ('c_eduheld', 'C', 'c@tl-sink.local', 'r_edu', null), ('c_nobody', 'D', 'd@tl-sink.local', null, null),
    ('c_mine', 'E', 'e@tl-sink.local', 'r_med', null)`);
  // a BDE's list marked Medical is Medical's (0184: one pool per department); one with no department stays the BDE's
  await q(`insert into recruiters (id, user_id, name, email, company_id, department) values ('r_bde', null, 'Bde', 'bde.dp@tl-sink.local', 'co_dp', 'BDE')`);
  await q(`insert into candidates (id, name, email, owner_recruiter_id, pool_department) values ('c_bde', 'F', 'f@tl-sink.local', 'r_bde', 'Medical'), ('c_bdefree', 'H', 'h@tl-sink.local', 'r_bde', null)`);
  med = makeClient(BASE);
  await med.get('/api/health');
  const r = await med.post('/api/auth/login', { email: 'med.dp@tl-sink.local', password: 'Test12345pw', role: 'recruiter' });
  assert.equal(r.status, 200);
});

test('the list, a profile and the page load leave the other departments out', async () => {
  const list = await med.get('/api/candidates?limit=100');
  assert.deepEqual(list.body.candidates.map((x) => x.id).sort(), ['c_bde', 'c_medpool', 'c_mine', 'c_nobody']);
  assert.notEqual((await med.get('/api/candidates/c_edupool')).status, 200);
  assert.equal((await med.get('/api/candidates/c_medpool')).status, 200);
  assert.notEqual((await med.get('/api/candidates/c_bdefree')).status, 200);
  const boot = await med.get('/api/bootstrap');
  assert.ok(!JSON.stringify(boot.body).includes('c_eduheld'));
});

test('an import by a Medical recruiter is Medical whatever was sent', async () => {
  await med.post('/api/candidates/import', { text: 'Name,Phone\nNew Person,9848012377\n', poolDepartment: 'Education' });
  assert.equal((await q(`select pool_department as d from candidates where name = 'New Person'`))[0].d, 'Medical');
});

test('what a recruiter imported is theirs to see, new or already there (0180)', async () => {
  // c_bde is the BDE's; once it is in the Medical recruiter's own file it shows to them
  await q(`insert into candidate_imports (id, filename, format, total_rows, merged_count, recruiter_id) values ('imp_dp', 'x.csv', 'csv', 1, 1, 'r_med')`);
  await q(`insert into candidate_merge_logs (candidate_id, import_id, matched_on, incoming, filled) values ('c_bde', 'imp_dp', 'email', '{}'::jsonb, '{}'::jsonb)`);
  assert.ok((await q(`select my_imported_ids('r_med') as id`)).some((r) => r.id === 'c_bde'));
  assert.ok((await q(`select pool_visible_ids('r_med') as id`)).some((r) => r.id === 'c_bde'));
});

test('the department filter counts the importer\'s department when the list was not marked (0181)', async () => {
  await q(`insert into candidates (id, name, email, owner_recruiter_id) values ('c_nomark', 'G', 'g@tl-sink.local', 'r_med')`);
  const ids = (await q(`select department_candidate_ids('Medical') as id`)).map((r) => r.id);
  assert.ok(ids.includes('c_nomark'));
  assert.ok(ids.includes('c_bde'), 'a list marked Medical stays Medical');
  assert.ok(!(await q(`select department_candidate_ids('Education') as id`)).some((r) => r.id === 'c_nomark'));
});


test('HR sees only HR\'s own people, not the whole database (0189)', async () => {
  await q(`insert into recruiters (id, user_id, name, email, company_id, department) values ('r_hr', null, 'Hr', 'hr.dp@tl-sink.local', 'co_dp', 'HR')`);
  await q(`insert into candidates (id, name, email, owner_recruiter_id) values ('c_hr', 'I', 'i@tl-sink.local', 'r_hr')`);
  assert.deepEqual((await q(`select pool_visible_ids('r_hr') as id`)).map((r) => r.id).filter((v, n, a) => a.indexOf(v) === n), ['c_hr']);
  assert.ok((await q(`select pool_visible_ids('r_med') as id`)).some((r) => r.id === 'c_nobody'));
});

test('HR: a whole mobile number finds the one person, and only then can HR open them', async () => {
  const { hashPassword } = await import('../src/auth.js');
  const [u] = await q(`insert into users (email, password_hash, role) values ('hr2.dp@tl-sink.local', $1, 'recruiter') returning id`,
    [await hashPassword('Test12345pw')]);
  await q(`insert into recruiters (id, user_id, name, email, company_id, department) values ('r_hr2', $1, 'Hr2', 'hr2.dp@tl-sink.local', 'co_dp', 'HR')`, [u.id]);
  await q(`update candidates set phone = '+91 91829 00001' where id = 'c_eduheld'`);
  const hr = makeClient(BASE);
  await hr.get('/api/health');
  assert.equal((await hr.post('/api/auth/login', { email: 'hr2.dp@tl-sink.local', password: 'Test12345pw', role: 'recruiter' })).status, 200);
  const ids = async (text) => (await hr.get('/api/candidates?q=' + encodeURIComponent(text))).body.candidates.map((x) => x.id);
  assert.notEqual((await hr.get('/api/candidates/c_eduheld')).status, 200);
  assert.deepEqual(await ids('91829000'), []);
  assert.deepEqual(await ids('9182900001'), ['c_eduheld']);
  /* the screen keeps an availability chip picked: the whole number still finds the person */
  assert.deepEqual((await hr.get('/api/candidates?q=9182900001&availability=actively_looking')).body.candidates.map((x) => x.id), ['c_eduheld']);
  assert.equal((await hr.get('/api/candidates/c_eduheld')).status, 200);
  assert.notEqual((await hr.get('/api/candidates/c_medpool')).status, 200);
  /* kept on disk: a restart must not forget what HR had found */
  assert.ok(JSON.parse((await import('node:fs')).readFileSync(process.env.HR_LOOKUPS_FILE, 'utf8')).r_hr2.includes('c_eduheld'));
  assert.deepEqual((await med.get('/api/candidates?q=9182900001')).body.candidates, []);
});

test('shutdown', async () => { server.close(); setTimeout(() => process.exit(), 500); });
