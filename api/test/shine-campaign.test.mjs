/** Shine's "email campaign" response is read, and mails that waited for it are imported by the next re-read. Made-up people. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestDb, applyTestEnv } from './harness.mjs';
import { parseShine } from '../src/intake/shine.js';
import { bodyOf } from '../src/intake/mime.js';

const ROLE = 'Urgent | Hiring For Hr Recruiter- Walk In Drive';
const card = (avatar, name) => `<html><body><p>Do Not forward this mail, it contains links which allow direct login to your Shine account.</p>
<div><img src="x" alt=""></div><div>Hi <b>acmeaccount</b>, you just received an application for your email campaign</div><div><b>${ROLE}</b></div>
<table><tr><td><div>${avatar}</div></td><td><div>${name}</div><div>Experience: 1 Yrs 0 Month</div><div>Skills: recruitment, sourcing</div></td></tr></table></body></html>`;
const raw = (avatar, name) => ['Message-ID: <m1@mailer.test>', 'From: recruiters@alerts.shine.com', 'To: inbox@tl-mailbox-test.in',
  `Subject: Email Response-${ROLE}`, 'MIME-Version: 1.0', 'Content-Type: text/html; charset=utf-8', '', card(avatar, name), ''].join('\r\n');
const read = (avatar, name) => parseShine({ text: bodyOf(raw(avatar, name)).text, subject: `Email Response-${ROLE}` });

test('the name, role and labelled lines are read', () => {
  const r = read('VV', 'Vaani Verma');
  assert.equal(r.name, 'Vaani Verma');
  assert.equal(r.appliedRole, ROLE);
  assert.deepEqual(r.skills, ['recruitment', 'sourcing']);
  assert.equal(read('', 'Vaani Verma').name, 'Vaani Verma');
});

test('a line that is not a name is left for a human', () => {
  assert.equal(read('', 'View Profile'), null);
  assert.equal(read('', '3 Yrs 0 Month'), null);
});

let dbh;
test('a waiting mail is imported when it is read again, and tried only once', async () => {
  dbh = await startTestDb(5741);
  applyTestEnv(dbh.url, { DISABLE_BACKGROUND_WORK: 'true', AI_API_KEY: '' });
  const q = async (sql, p) => (await dbh.db.query(sql, p)).rows;
  const { rereadNoName } = await import('../src/intake/process.js');
  const [u] = await q(`insert into users (email, password_hash, role) values ('hr.sc@tl-sink.local','x','recruiter') returning id`);
  await q(`insert into companies (id, name) values ('co_sc', 'Shine Co')`);
  await q(`insert into recruiters (id, user_id, name, email, company_id, department) values ('r_sc', $1, 'Hr', 'hr.sc@tl-sink.local', 'co_sc', 'HR')`, [u.id]);
  await q(`insert into email_mailboxes (id, address, provider, recruiter_id, source, status) values ('mb_sc', 'inbox@tl-mailbox-test.in', 'imap', 'r_sc', 'shine', 'connected')`);
  const add = (mid, name) => q(`insert into email_messages (id, mailbox_id, message_id, from_address, to_address, subject, status, reason, raw)
    values ($1,'mb_sc',$1,'recruiters@alerts.shine.com','inbox@tl-mailbox-test.in',$2,'needs_review','No candidate name could be read from this email.',$3)`,
    [mid, `Email Response-${ROLE}`, raw('VV', name)]);
  await add('msg_ok', 'Vaani Verma');
  await add('msg_bad', 'View Profile');
  await rereadNoName(null, 'mb_sc');
  assert.equal((await q(`select count(*)::int n from candidates where name = 'Vaani Verma'`))[0].n, 1);
  assert.notEqual((await q(`select reason from email_messages where id = 'msg_ok'`))[0].reason, 'No candidate name could be read from this email.');
  const ok = (await q(`select status, reason from email_messages where id = 'msg_ok'`))[0];
  assert.equal(ok.status, 'processed');
  assert.match(ok.reason, /No phone or email in this mail and it carried no resume/);
  assert.match((await q(`select reason from email_messages where id = 'msg_bad'`))[0].reason, /read again/);
  assert.equal((await rereadNoName(null, 'mb_sc')).tried, 0);
});

test('rows held only for missing phone and email become imports', async () => {
  const q = async (sql) => (await dbh.db.query(sql)).rows;
  const app = (await q(`select id from applications limit 1`))[0].id;
  const old = 'No email address or mobile number could be read from this email or the attached CV, so this candidate cannot be contacted automatically. Their resume is on the profile - open it to add the details. Application X was still created.';
  await q(`insert into email_messages (id, mailbox_id, message_id, status, reason, application_id) values
    ('o1','mb_sc','o1','needs_review','${old}','${app}'),
    ('o2','mb_sc','o2','needs_review','An attached file (a.pdf) could not be stored as a resume. ${old}','${app}')`);
  const { readFileSync } = await import('node:fs');
  await dbh.db.exec(readFileSync(new URL('../../supabase/migrations/0190_no_contact_is_imported.sql', import.meta.url), 'utf8'));
  const st = async (id) => (await q(`select status from email_messages where id = '${id}'`))[0].status;
  assert.equal(await st('o1'), 'processed');
  assert.equal(await st('o2'), 'needs_review', 'a resume that could not be stored still needs a human');
});

test.after(async () => { try { await dbh?.stop?.(); } catch { /* the test database */ } });

/* the real card has no labels: the layout seen in HR's mailbox, with a made-up person */
const plainCard = `<html><body><div>Hi <b>acmeaccount</b>, you just received an application for your email campaign</div><p>${ROLE}</p>
<table><tr><td>VV</td></tr></table><h1>Vaani Verma</h1><div><span>2 Yrs 6 Month</span><span>Rs 3.5 Lakh / Yr</span><span>Pune</span></div>
<div>Education</div><div>B.Tech / B.E, Computers</div><div>Example College</div><div>Diploma, Computers</div><div>Example Polytechnic</div>
<div>Key skills</div><span>python</span><span>sql</span><div>&nbsp;</div><div>Applied</div><div>30 Dec 2026</div><a>View Profile</a></body></html>`;

test('the unlabelled card gives experience, salary, city, education and skills; no contact details exist to read', () => {
  const mail = raw('VV', 'x').replace(card('VV', 'x'), plainCard);
  const r = parseShine({ text: bodyOf(mail).text, raw: mail, subject: `Email Response-${ROLE}` });
  assert.equal(r.name, 'Vaani Verma');
  assert.equal(r.experience, '2 Yrs 6 Month');
  assert.equal(r.expYears, 2.5);
  assert.equal(r.currentCtc, 'Rs 3.5 Lakh / Yr');
  assert.equal(r.location, 'Pune');
  assert.equal(r.education, 'B.Tech / B.E, Computers - Example College; Diploma, Computers - Example Polytechnic');
  assert.deepEqual(r.skills, ['python', 'sql']);
});
