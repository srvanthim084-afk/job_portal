/* One pool per department, shared by its recruiters and the BDEs seated for it (0184). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestDb } from './harness.mjs';

test('who sees which department people', async () => {
  const { db, stop } = await startTestDb(4475);
  const q = async (sql, p) => (await db.query(sql, p)).rows;
  const rec = (id, dept, seat) => db.query("insert into recruiters (id, name, email, department, position_code) values ($1,$1,$1||'@x.test',$2,$3)", [id, dept, seat]);
  await rec('edu1', 'Education', 'EDU-1'); await rec('med1', 'Medical', 'MED-1');
  await rec('bdeEdu', 'BDE', 'BDE-EDU-1'); await rec('bdeNone', 'BDE', null); await rec('bdeOther', 'BDE', null);
  const person = (id, owner, pool) => db.query('insert into candidates (id, name, owner_recruiter_id, pool_department) values ($1,$1,$2,$3)', [id, owner, pool]);
  await person('byEdu', 'edu1', null); await person('byMed', 'med1', null);
  await person('bdeForEdu', 'bdeOther', 'Education'); await person('bdeForMed', 'bdeOther', 'Medical'); await person('bdeUntagged', 'bdeOther', null);
  await person('bdeOwn', 'bdeNone', 'Medical'); await person('website', null, null);
  const sees = async (r) => (await q('select distinct pool_visible_ids as id from pool_visible_ids($1) order by 1', [r])).map((x) => x.id);
  assert.deepEqual(await sees('edu1'), ['bdeForEdu', 'byEdu', 'website']);
  assert.deepEqual(await sees('med1'), ['bdeForMed', 'bdeOwn', 'byMed', 'website']);
  assert.deepEqual(await sees('bdeEdu'), ['bdeForEdu', 'byEdu']);
  assert.deepEqual(await sees('bdeNone'), ['bdeOwn']);
  const totals = async (r) => (await q('select * from department_totals($1) order by 1', [r])).map((x) => `${x.department}:${x.people}`);
  assert.deepEqual(await totals('bdeEdu'), ['Education:2']);
  assert.deepEqual(await totals(''), ['Education:2', 'Manufacturing:0', 'Medical:3']);
  if (stop) await stop();
});
