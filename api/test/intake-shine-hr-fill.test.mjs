/** The HR mailbox's Shine candidates are filled from their own mails, once, empty fields only. Made-up people. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestDb, applyTestEnv } from './harness.mjs';

let dbh;
test.after(async () => { try { await dbh?.stop?.(); } catch { /* the test database */ } });
const q = async (sql, p) => (await dbh.db.query(sql, p)).rows;

const ROLE = 'Hiring For Hr Recruiter';
const mail = ['Message-ID: <m1@mailer.test>', 'From: recruiters@alerts.shine.com', `Subject: Email Response-${ROLE}`, 'MIME-Version: 1.0',
  'Content-Type: text/html; charset=utf-8', '', `<html><body><div>Hi <b>acmeaccount</b>, you just received an application for your email campaign</div><p>${ROLE}</p>
<h1>Vaani Verma</h1><div><span>2 Yrs 6 Month</span><span>Rs 3.5 Lakh / Yr</span><span>Pune</span></div>
<div>Education</div><div>B.Tech, Computers</div><div>Example College</div><div>Key skills</div><span>python</span><span>sql</span><div>Applied</div></body></html>`, ''].join('\r\n');

test('empty fields are filled from the mail, what is there stays, and it runs once', async () => {
  dbh = await startTestDb(5745);
  applyTestEnv(dbh.url, { DISABLE_BACKGROUND_WORK: 'true', AI_API_KEY: '' });
  const { fillShineHrCandidates } = await import('../src/intake/shine-hr-fill.js');
  const [u] = await q(`insert into users (email, password_hash, role) values ('hr.fill@tl-sink.local','x','recruiter') returning id`);
  await q(`insert into companies (id, name) values ('co_f', 'Shine Co')`);
  await q(`insert into recruiters (id, user_id, name, email, company_id, department) values ('r_f', $1, 'Hr', 'hr.fill@tl-sink.local', 'co_f', 'HR')`, [u.id]);
  await q(`insert into email_mailboxes (id, address, provider, recruiter_id, source, status) values ('mb_f', 'hr@tl-mailbox-test.in', 'imap', 'r_f', 'shine', 'connected')`);
  await q(`insert into candidates (id, name, location, phone) values ('c_v', 'Vaani Verma', 'Nagpur', '9876501234')`);
  await q(`insert into email_messages (id, mailbox_id, message_id, from_address, subject, status, candidate_id, raw, received_at)
    values ('m_v','mb_f','m_v','recruiters@alerts.shine.com',$1,'processed','c_v',$2, now())`, [`Email Response-${ROLE}`, mail]);
  await q(`delete from candidate_match_queue`);

  assert.deepEqual(await fillShineHrCandidates({ address: 'hr@tl-mailbox-test.in' }), { filled: 1 });
  const c = (await q(`select exp, exp_years::float y, location, phone, education, skills, ctc from candidates where id = 'c_v'`))[0];
  assert.deepEqual([c.exp, c.y, c.location, c.phone, c.education, c.skills, c.ctc],
    ['2 Yrs 6 Month', 2.5, 'Nagpur', '9876501234', 'B.Tech, Computers - Example College', ['python', 'sql'], 'Rs 3.5 Lakh / Yr']);
  assert.equal((await q(`select count(*)::int n from candidate_match_queue`))[0].n, 0);
  assert.deepEqual((await q(`select detail from one_time_runs`))[0].detail, [{ id: 'c_v', fields: ['exp', 'exp_years', 'education', 'skills', 'ctc'] }]);
  assert.deepEqual(await fillShineHrCandidates({ address: 'hr@tl-mailbox-test.in' }), { done: true });
});
