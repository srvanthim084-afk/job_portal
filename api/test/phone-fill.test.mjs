/** Phones written in spaced groupings are read; Shine people with no phone get it from their stored resume, once. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestDb, applyTestEnv } from './harness.mjs';

const phoneOf = async (line) => { const { extractFields } = await import('../src/resume/fields.js'); return extractFields(`Asha Rao\n${line}\nSkills: nursing`).fields.phone || ''; };

let dbh;
test('a Shine candidate with no phone gets it from the stored resume, once', async () => {
  dbh = await startTestDb(5745);
  applyTestEnv(dbh.url, { DISABLE_BACKGROUND_WORK: 'true', STORAGE_LOCAL_DIR: './var/test-phone-fill' });
  const { getStorage } = await import('../src/storage.js');
  await getStorage().put('candidates/cand_pf1/cv.txt', Buffer.from('Asha Rao\nMobile No: +91 99887 76655\nNurse'));
  await dbh.db.query(`insert into candidates (id, name, resume_storage_path) values ('cand_pf1', 'Asha Rao', 'candidates/cand_pf1/cv.txt')`);
  await dbh.db.query(`insert into companies (id, name) values ('co_pf', 'Test Co') on conflict do nothing`);
  await dbh.db.query(`insert into jobs (id, title, company_id, status) values ('job_pf', 'Staff Nurse', 'co_pf', 'open')`);
  const job = 'job_pf';
  await dbh.db.query(`insert into applications (id, job_id, candidate_id, stage, source) values ('app_pf1', $1, 'cand_pf1', 'applied', 'shine')`, [job]);
  const { fillShinePhones } = await import('../src/intake/phone-fill.js');
  const r = await fillShinePhones();
  assert.equal(r.filled, 1, JSON.stringify(r));
  assert.equal((await dbh.db.query(`select phone from candidates where id = 'cand_pf1'`)).rows[0].phone, '9988776655');
  assert.deepEqual(await fillShinePhones(), { done: true });
});

test('spaced and grouped mobiles are read; other long numbers are not', async () => {
  for (const line of ['+91 99887 76655', 'Mobile: +91 9988 77 66 55', '📞 +91 – 9 9 8 8 7 7 6 6 5 5', '+(91)-9988776655', 'Ph .9988776655/w']) {
    assert.equal(await phoneOf(line), '9988776655', line);
  }
  for (const line of ['Aadhaar: 9988 7766 5544', 'Account 99887766554433']) assert.equal(await phoneOf(line), '', line);
});

test.after(async () => { try { await dbh?.stop?.(); } catch { /* the test database */ } });
