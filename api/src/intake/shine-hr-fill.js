/**
 * The HR mailbox's Shine campaign candidates, filled from their own mails - ONCE (2026-12-31).
 *
 * Their cards were imported before the reader could read them, so they are
 * name only. Experience, city, education, skills and salary are filled where
 * EMPTY; no name, email or phone is touched and nobody is written to.
 *
 * It runs inside the portal because the embedded database serves one
 * connection: a script connecting from outside stopped the portal starting.
 * What was filled is kept in one_time_runs, which is also the "done" mark.
 */
import { withUser } from '../db.js';
import { bodyOf } from './mime.js';
import { parseShine } from './shine.js';

const ENGINE = { userId: '', role: 'admin', profileId: null };
export const HR_FILL = 'shine_hr_fill_2026_12_31';
const HR_BOX = 'internalhr.tmlink@gmail.com';

const empty = (v) => v === null || v === undefined || String(v).trim() === '' || (Array.isArray(v) && !v.length);

export async function fillShineHrCandidates({ address = HR_BOX } = {}) {
  return withUser(ENGINE, async (c) => {
    if ((await c.query(`select 1 from one_time_runs where name = $1`, [HR_FILL])).rows.length) return { done: true };

    const mails = (await c.query(
      `select distinct on (m.candidate_id) m.candidate_id as id, m.raw, m.subject, m.from_address
         from email_messages m join email_mailboxes b on b.id = m.mailbox_id
        where b.address = $1 and m.candidate_id is not null and m.raw is not null
        order by m.candidate_id, m.received_at desc`, [address])).rows;
    if (!mails.length) return { filled: 0 };

    const waiting = async () => (await c.query(`select candidate_id from candidate_match_queue`)).rows.map((r) => r.candidate_id);
    const queuedBefore = new Set(await waiting());
    const undo = [];

    for (const m of mails) {
      const sh = parseShine({ raw: m.raw, subject: m.subject, from: m.from_address, text: (bodyOf(m.raw) || {}).text || '' });
      if (!sh) continue;
      const found = {
        exp: sh.experience || null, exp_years: sh.expYears || null, location: sh.location || null,
        education: sh.education || null, skills: (sh.skills || []).length ? sh.skills : null, ctc: sh.currentCtc || null,
      };
      const now = (await c.query(
        `select exp, exp_years, location, education, skills, ctc from candidates where id = $1`, [m.id])).rows[0];
      if (!now) continue;
      const fields = Object.keys(found).filter((f) => !empty(found[f]) && empty(now[f]));
      if (!fields.length) continue;
      await c.query(
        `update candidates set ${fields.map((f, i) => `${f} = $${i + 2}`).join(', ')} where id = $1`,
        [m.id, ...fields.map((f) => found[f])]);
      undo.push({ id: m.id, fields });
    }

    // New skills queue a job-match email: take out exactly what this run added.
    const mine = new Set(undo.map((u) => u.id));
    for (const id of await waiting()) {
      if (mine.has(id) && !queuedBefore.has(id)) await c.query(`delete from candidate_match_queue where candidate_id = $1`, [id]);
    }

    // Every field listed was empty before, so undoing is emptying those fields.
    await c.query(`insert into one_time_runs (name, detail) values ($1, $2::jsonb)`, [HR_FILL, JSON.stringify(undo)]);
    return { filled: undo.length };
  });
}
