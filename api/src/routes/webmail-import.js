/**
 * Company (cPanel) webmail - import interested candidates only (0188).
 *
 * Admin -> Integrations -> Webmail Resume Import. The admin connects a company mailbox (IMAP over SSL) to one
 * recruiter; the normal mailbox timer reads it and the strict rule in intake/interest.js decides what comes in.
 * The password is sealed and no endpoint returns it. Sync and Disconnect are the ordinary mailbox routes.
 */
import { Router } from 'express';
import { z } from 'zod';
import { withUser } from '../db.js';
import { wrap, ApiError } from '../errors.js';
import { requireAuth, requireRole } from '../auth.js';
import { sealSecrets, secretKeyConfigured } from '../publishing/secrets.js';
import { testImapLogin } from '../intake/mailbox.js';
import { interestGated } from '../intake/interest.js';
import { syncMailbox } from '../intake/process.js';
import { explainLoginFailure } from './source-mailboxes.js';

const newId = () => `mbx_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const running = new Set();

const Connect = z.object({
  recruiterId: z.string().trim().min(1, 'Select a recruiter.').max(64),
  address: z.string().trim().toLowerCase().email('That is not a valid email address.').max(160),
  password: z.string().min(1, 'Enter the mailbox password.').max(256),
  host: z.string().trim().max(200).optional(),
  port: z.coerce.number().int().min(1).max(65535).optional().default(993),
});

export default function webmailImportRoutes() {
  const r = Router();
  const admin = [requireAuth(), requireRole('admin')];

  /** Counts, mailboxes and the last emails looked at. */
  r.get('/intake/webmail-import', ...admin, wrap(async (req, res) => {
    const out = await withUser(req.session, async (c) => {
      const boxes = (await c.query(
        `select b.*, rec.name as recruiter_name from email_mailboxes b
           left join recruiters rec on rec.id = b.recruiter_id where b.source is null order by b.created_at`)).rows
        .filter(interestGated);
      const ids = boxes.map((b) => b.id);
      const stats = (await c.query(
        `select
           count(*) filter (where parsed->'gate' is not null or status = 'failed')::int as checked,
           count(*) filter (where (parsed->'gate'->>'interested')::boolean)::int as interested,
           count(*) filter (where (parsed->'gate'->>'passed')::boolean and not coalesce((parsed->'gate'->>'existing')::boolean, false)
                              and candidate_id is not null)::int as imported,
           count(*) filter (where status = 'ignored' and parsed->'gate' is not null)::int as skipped,
           count(*) filter (where (parsed->'gate'->>'existing')::boolean)::int as duplicates,
           count(*) filter (where status = 'failed')::int as failed
         from email_messages where mailbox_id = any($1)`, [ids])).rows[0];
      const recent = (await c.query(
        `select from_address, subject, received_at, status, reason from email_messages
          where mailbox_id = any($1) and (parsed->'gate' is not null or status = 'failed')
          order by received_at desc nulls last limit 50`, [ids])).rows;
      const recruiters = (await c.query(`select id, name, email from recruiters order by name`)).rows;
      return { boxes, stats, recent, recruiters };
    });
    res.json({
      canStoreCredentials: secretKeyConfigured(),
      stats: out.stats,
      recruiters: out.recruiters,
      mailboxes: out.boxes.map((b) => ({
        id: b.id, address: b.address, host: (b.config || {}).host || undefined, recruiterName: b.recruiter_name || undefined,
        status: running.has(b.id) ? 'processing' : b.status,
        lastError: b.status === 'error' ? (b.last_error || undefined) : undefined,
        lastSyncAt: b.last_sync_at || undefined,
      })),
      recent: out.recent.map((m) => ({ from: m.from_address, subject: m.subject, receivedAt: m.received_at, status: m.status, reason: m.reason })),
    });
  }));

  /** Connect: the login is proved before anything is saved; the first sync starts at once. */
  r.post('/intake/webmail-connections', ...admin, wrap(async (req, res) => {
    const parsed = Connect.safeParse(req.body || {});
    if (!parsed.success) {
      const details = {};
      for (const i of parsed.error.issues) details[i.path.join('.') || 'body'] = i.message;
      throw new ApiError(422, 'VALIDATION_FAILED', 'Please check the highlighted fields.', details);
    }
    const b = parsed.data;
    if (!secretKeyConfigured()) {
      throw new ApiError(503, 'INTEGRATION_SECRET_KEY_MISSING', 'The server cannot store mailbox passwords safely yet (INTEGRATION_SECRET_KEY is not set).');
    }
    const host = b.host || `mail.${b.address.split('@')[1]}`;
    if (!interestGated({ provider: 'imap', address: b.address, config: { host } })) {
      throw new ApiError(422, 'VALIDATION_FAILED', 'This screen is for company webmail (cPanel) only, not Gmail or Outlook.', { address: 'Use a company mailbox.' });
    }
    const login = await testImapLogin({ host, port: b.port, user: b.address, password: b.password });
    if (!login.ok) throw new ApiError(400, 'MAILBOX_LOGIN_FAILED', explainLoginFailure(login, { provider: 'other', host }));

    let id;
    try {
      id = await withUser(req.session, async (c) => (await c.query(
        `select webmail_mailbox_save($1,$2,$3,$4::jsonb,$5) as id`,
        [newId(), b.address, b.recruiterId, JSON.stringify({ host, port: b.port }), sealSecrets({ user: b.address, password: b.password })])).rows[0].id);
    } catch (err) {
      const m = String(err.message || '');
      if (/MAILBOX_OTHER_SOURCE/.test(m)) throw new ApiError(409, 'MAILBOX_OTHER_SOURCE', 'This mailbox is already connected for Naukri / Shine import.');
      if (/NO_SUCH_RECRUITER/.test(m)) throw new ApiError(422, 'VALIDATION_FAILED', 'Select a recruiter who exists.', { recruiterId: 'Select a recruiter.' });
      throw err;
    }
    running.add(id);
    syncMailbox(req.session, id, { limit: 100 })
      .catch((err) => console.error('[webmail-import] the first sync failed:', err.message))
      .finally(() => running.delete(id));
    res.status(201).json({ id, message: 'Mailbox connected. The login was verified and the first sync has started.' });
  }));

  return r;
}
