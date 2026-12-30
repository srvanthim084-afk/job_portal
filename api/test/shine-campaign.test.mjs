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
  assert.match((await q(`select reason from email_messages where id = 'msg_bad'`))[0].reason, /read again/);
  assert.equal((await rereadNoName(null, 'mb_sc')).tried, 0);
});

test.after(async () => { try { await dbh?.stop?.(); } catch { /* the test database */ } });
