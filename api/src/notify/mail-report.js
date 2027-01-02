/**
 * "Did the mails go?" for the Administrator (2027-01-02): what the delivery ledger (0175, message_events) recorded, counted by kind
 * and result for the last 24 hours and 7 days, and the latest failures with their reason. Addresses and numbers are masked.
 */
import { withUser } from '../db.js';

const ENGINE = { userId: '', role: 'admin', profileId: null };

export const maskAddress = (v) => String(v || '')
  .replace(/([^\s@<>"]{1,2})[^\s@<>"]*@([^\s@<>"]+)/g, '$1***@$2')
  .replace(/\d{6,}(?=\d{4})/g, '******');

export async function mailReport() {
  const counts = (await withUser(ENGINE, (c) => c.query(
    `select channel, type,
            count(*) filter (where accepted_at is not null and state <> 'failed' and created_at > now() - interval '24 hours')::int as sent_day,
            count(*) filter (where state = 'failed' and created_at > now() - interval '24 hours')::int as failed_day,
            count(*) filter (where accepted_at is not null and state <> 'failed')::int as sent_week,
            count(*) filter (where state = 'failed')::int as failed_week,
            count(*) filter (where state in ('queued','unknown') and accepted_at is null)::int as waiting_week
       from message_events where created_at > now() - interval '7 days'
      group by channel, type order by channel, type`))).rows;
  const failures = (await withUser(ENGINE, (c) => c.query(
    `select created_at, channel, type, recipient, reason from message_events
      where state = 'failed' and created_at > now() - interval '7 days' order by created_at desc limit 20`))).rows;
  return {
    counts,
    failures: failures.map((f) => ({ at: f.created_at, channel: f.channel, type: f.type, to: maskAddress(f.recipient), reason: maskAddress(f.reason).slice(0, 200) })),
  };
}
