/** Mails that failed on a taken candidate number are read again from the mailbox, once. Made-up people. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestDb, applyTestEnv } from './harness.mjs';

let dbh;
test.after(async () => { try { await dbh?.stop?.(); } catch { /* the test database */ } });
const q = async (sql, p) => (await dbh.db.query(sql, p)).rows;
const BAD = 'duplicate key value violates unique constraint "candidates_candidate_code_idx"';

test('a number already taken is passed over', async () => {
  dbh = await startTestDb(5743);
  applyTestEnv(dbh.url, { DISABLE_BACKGROUND_WORK: 'true', AI_API_KEY: '' });
  await q(`insert into candidates (id, name, candidate_code) values ('c_taken', 'Taken One', 'TL-CAN-000002')`);
  await q(`update candidate_code_seq set n = 1 where id = 1`);
  await q(`insert into candidates (id, name) values ('c_next', 'Next One')`);
  assert.equal((await q(`select candidate_code c from candidates where id = 'c_next'`))[0].c, 'TL-CAN-000003');
});

test('only the failed mails are fetched and imported, nobody is written to, and each is tried once', async () => {
  const { mailboxProvider } = await import('../src/intake/mailbox.js');
  const { rereadFailed } = await import('../src/intake/process.js');
  const [u] = await q(`insert into users (email, password_hash, role) values ('hr.rf@tl-sink.local','x','recruiter') returning id`);
  await q(`insert into companies (id, name) values ('co_rf', 'Shine Co')`);
  await q(`insert into recruiters (id, user_id, name, email, company_id, department) values ('r_rf', $1, 'Hr', 'hr.rf@tl-sink.local', 'co_rf', 'HR')`, [u.id]);
  await q(`insert into email_mailboxes (id, address, provider, recruiter_id, source, status) values ('mb_rf', 'inbox@tl-mailbox-test.in', 'imap', 'r_rf', 'shine', 'connected')`);
  for (const id of ['m_ok', 'm_gone']) {
    await q(`insert into email_messages (id, mailbox_id, message_id, from_address, status, reason, received_at)
      values ($1,'mb_rf',$1,'recruiters@alerts.shine.com','failed',$2, now() - interval '20 days')`, [id, BAD]);
  }
  const provider = mailboxProvider('imap');
  const real = provider.fetchNew;
  let asked;
  provider.fetchNew = async (_box, opts) => {
    asked = opts;
    return [{ messageId: 'm_ok', from: 'recruiters@alerts.shine.com', to: 'inbox@tl-mailbox-test.in', subject: 'Email Response-Hiring for Radiologist',
      text: 'You have received an email response for Hiring for Radiologist.\nThe candidate profile is detailed below:\nR\nReena Rao\nTechnician\nBhopal\nExperience: 3 Yrs 6 Month\nDesired Location: Indore', receivedAt: new Date(), attachments: [{ filename: 'Reena Rao.txt', size: 200,
        buffer: Buffer.from('Reena Rao\nEmail: reena.rao@cand-mailbox-test.in\nPhone: 9876501234\nSkills: CT scan, MRI safety\nEducation: PG Diploma Radiology\nExperience: 3 years as technician at a hospital in Bhopal.\n') }] }];
  };
  try {
    const out = await rereadFailed(null, 'mb_rf');
    assert.deepEqual([...asked.only].sort(), ['m_gone', 'm_ok']);
    assert.equal(out.tried, 2);
    assert.equal((await q(`select count(*)::int n from candidates where name = 'Reena Rao'`))[0].n, 1);
    const c = (await q(`select phone, email, location, preferred_location, exp, exp_years::float y from candidates where name = 'Reena Rao'`))[0];
    assert.deepEqual([c.phone, c.email, c.location, c.preferred_location, c.exp, c.y],
      ['9876501234', 'reena.rao@cand-mailbox-test.in', 'Bhopal', 'Indore', '3 Yrs 6 Month', 3.5]);
    assert.match((await q(`select reason from email_messages where id = 'm_gone'`))[0].reason, /read again/);
    assert.notEqual((await q(`select status from email_messages where id = 'm_ok'`))[0].status, 'failed');
    assert.equal((await rereadFailed(null, 'mb_rf')).tried, 0);
  } finally { provider.fetchNew = real; }
});
