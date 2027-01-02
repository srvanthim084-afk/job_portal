/**
 * Shine people with a resume but no phone: the number is read from the stored resume and filled where EMPTY - ONCE (2027-01-02).
 *
 * Only the phone is written. A number another candidate already holds is not used, nobody is written to (a job-match email the
 * change would queue is taken out), and what was filled is kept in one_time_runs, which is also the "done" mark.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { withUser } from '../db.js';
import { config } from '../config.js';
import { getStorage } from '../storage.js';
import { extractResumeText } from '../resume/extract.js';
import { extractFields } from '../resume/fields.js';

const ENGINE = { userId: '', role: 'admin', profileId: null };
export const PHONE_FILL = 'shine_phone_fill_2027_01_02';
const mobile = (f) => [f.phone, f.altPhone].filter(Boolean).map((v) => String(v).replace(/\D/g, '').slice(-10)).find((v) => /^[6-9]\d{9}$/.test(v)) || '';

/* the stored keys first; if neither file is there, the newest documents of the candidate's own folder */
async function filesOf(row) {
  const out = [];
  for (const key of [...new Set([row.resume_storage_path, ...(row.paths || [])].filter(Boolean))].slice(0, 3)) {
    try { out.push({ name: key, buf: await getStorage().get(key) }); } catch { /* not there */ }
  }
  if (out.length || !/^[A-Za-z0-9_-]+$/.test(row.id)) return out;
  const dir = resolve(config.storageLocalDir, 'candidates', row.id);
  try {
    const names = (await readdir(dir, { recursive: true })).filter((n) => /\.(pdf|docx?|txt)$/i.test(n)).slice(-3);
    for (const n of names) out.push({ name: n, buf: await readFile(join(dir, n)) });
  } catch { /* no folder */ }
  return out;
}

export async function fillShinePhones() {
  const rows = await withUser(ENGINE, async (c) => {
    if ((await c.query(`select 1 from one_time_runs where name = $1`, [PHONE_FILL])).rows.length) return null;
    return (await c.query(
      `select c.id, c.resume_storage_path, array_remove(array_agg(a.resume_path), null) as paths
         from candidates c join applications a on a.candidate_id = c.id
        where a.source = 'shine' and coalesce(btrim(c.phone), '') = ''
        group by c.id, c.resume_storage_path`)).rows;
  });
  if (!rows) return { done: true };
  if (!rows.length) return { filled: 0 };

  const filled = []; const count = { people: rows.length, noFile: 0, noNumber: 0, alreadyTaken: 0 };
  for (const row of rows) {
    const files = await filesOf(row);
    if (!files.length) { count.noFile += 1; continue; }
    let phone = '';
    for (const f of files) {
      try { phone = mobile(extractFields((await extractResumeText(f.buf, f.name)).text).fields || {}); } catch { phone = ''; }
      if (phone) break;
    }
    if (!phone) { count.noNumber += 1; continue; }
    await withUser(ENGINE, async (c) => {
      const taken = (await c.query(
        `select 1 from candidates where id <> $1 and right(regexp_replace(coalesce(phone, ''), '\\D', '', 'g'), 10) = $2 limit 1`, [row.id, phone])).rows.length;
      if (taken) { count.alreadyTaken += 1; return; }
      const queued = (await c.query(`select 1 from candidate_match_queue where candidate_id = $1`, [row.id])).rows.length;
      const u = await c.query(`update candidates set phone = $2 where id = $1 and coalesce(btrim(phone), '') = '' returning id`, [row.id, phone]);
      if (!queued) await c.query(`delete from candidate_match_queue where candidate_id = $1`, [row.id]);
      if (u.rows.length) filled.push(row.id);
    });
  }
  await withUser(ENGINE, (c) => c.query(`insert into one_time_runs (name, detail) values ($1, $2::jsonb)`, [PHONE_FILL, JSON.stringify({ ...count, filled })]));
  return { ...count, filled: filled.length };
}
