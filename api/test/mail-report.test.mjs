/** The Administrator's "Mail & SMS report": sent / failed by kind, latest failures, addresses masked. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestDb, applyTestEnv } from './harness.mjs';

let dbh;
test('sent and failed are counted by kind and addresses are masked', async () => {
  dbh = await startTestDb(5744);
  applyTestEnv(dbh.url, { DISABLE_BACKGROUND_WORK: 'true' });
  await dbh.db.query(`insert into message_events (channel, type, recipient, state, reason) values
    ('email', 'welcome', 'ravi.kumar@example.com', 'accepted', null),
    ('email', 'welcome', 'sita@example.com', 'failed', '550 no such user sita@example.com'),
    ('sms', 'otp', '9876543210', 'delivered', null)`);
  await dbh.db.query(`update message_events set accepted_at = now() where state <> 'failed'`);
  // handed to the mail server, no delivery report ever comes: sent, not waiting
  await dbh.db.query(`insert into message_events (channel, type, recipient, state, accepted_at) values ('email', 'welcome', 'a@example.com', 'unknown', now())`);
  const { mailReport } = await import('../src/notify/mail-report.js');
  const r = await mailReport();
  const w = r.counts.find((c) => c.type === 'welcome');
  assert.deepEqual([w.sent_day, w.failed_day, w.sent_week, w.failed_week, w.waiting_week], [2, 1, 2, 1, 0]);
  assert.equal(r.counts.find((c) => c.type === 'otp').sent_day, 1);
  assert.equal(r.failures.length, 1);
  assert.equal(r.failures[0].to, 'si***@example.com');
  assert.ok(!JSON.stringify(r.failures).includes('sita@'));
});

test.after(async () => { try { await dbh?.stop?.(); } catch { /* the test database */ } });
