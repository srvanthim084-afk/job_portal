/** Every approved Omni-Channel WhatsApp template reaches the portal (not just the first 300); unchanged ones are not rewritten. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestDb, applyTestEnv } from './harness.mjs';

let dbh;
test('400 templates all arrive and a second sync changes nothing', async () => {
  dbh = await startTestDb(5743);
  applyTestEnv(dbh.url, { DISABLE_BACKGROUND_WORK: 'true' });
  const { receiveWhatsAppTemplates } = await import('../../../embed/omni-mirror.mjs');
  const { withUser } = await import('../src/db.js');
  const SYSTEM = { userId: '', role: 'admin', profileId: null };
  const list = Array.from({ length: 400 }, (_, i) => ({ id: `omni_t${i}`, name: `Template ${i}`, body: `Hello {{candidate_name}} ${i}`, waName: `tpl_${i}`, language: 'en', params: ['candidate_name'], usedIn: ['Omni-Channel'] }));
  const a = await receiveWhatsAppTemplates(withUser, SYSTEM, list);
  assert.deepEqual([a.saved, a.failed.length], [400, 0], JSON.stringify(a.failed.slice(0, 3)));
  const n = async (sql) => (await dbh.db.query(sql)).rows[0].n;
  assert.equal(await n(`select count(*)::int n from comm_templates where wa_name like 'tpl_%'`), 400);
  const before = await n(`select count(*)::int n from comm_template_versions`);
  await receiveWhatsAppTemplates(withUser, SYSTEM, list);
  assert.equal(await n(`select count(*)::int n from comm_template_versions`), before);
  // Marketing templates are removed, and one the portal synced itself is never sendable
  const r = await receiveWhatsAppTemplates(withUser, SYSTEM, list.slice(2), ['tpl_0', 'tpl_1']);
  assert.equal(r.removed, 2);
  assert.equal(await n(`select count(*)::int n from comm_templates where wa_name like 'tpl_%' and not archived`), 398);
  const { unsendable } = await import('../src/whatsapp/templates.js');
  const t = { kind: 'whatsapp', wa_name: 'x', approval_state: 'approved', wa_status: 'approved', wa: { category: 'MARKETING' } };
  assert.deepEqual(unsendable(t), ['Marketing templates are not used']);
  assert.deepEqual(unsendable({ ...t, wa: { category: 'UTILITY' } }), []);
});

test.after(async () => { try { await dbh?.stop?.(); } catch { /* the test database */ } });
