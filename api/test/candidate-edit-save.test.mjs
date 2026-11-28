/**
 * Editing a candidate saves: a resume's long education line no longer refuses the save, a save of only the changed fields works, and a refusal
 * names the field.   node --test test/candidate-edit-save.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestDb, applyTestEnv, makeClient } from './harness.mjs';

const DB_PORT = 5619;
const API_PORT = 9975;
const base = `http://127.0.0.1:${API_PORT}`;
const PW = 'EditSave123test';
const LONG = `B.E, Methodist College of Engineering / Osmania University. ${'Diploma, Government Polytechnic College. '.repeat(15)}`.trim();
let dbh, server, raw, rec;

test('boot', async () => {
  dbh = await startTestDb(DB_PORT);
  applyTestEnv(dbh.url, {
    PUBLIC_ORIGIN: base, DISABLE_BACKGROUND_WORK: 'true', AI_API_KEY: '',
    EMAIL_API_KEY: '', EMAIL_SMTP_HOST: '', EMAIL_SMTP_USER: '', EMAIL_SMTP_PASS: '',
    EMAILJS_SERVICE_ID: '', EMAILJS_TEMPLATE_ID: '', EMAILJS_PUBLIC_KEY: '', EMAILJS_PRIVATE_KEY: '',
    SMS_API_KEY: '', WHATSAPP_API_KEY: '',
  });
  raw = (sql, params) => dbh.db.query(sql, params);
  await raw(`insert into companies (id, name) values ('co_es', 'Edit Co')`);
  const { hashPassword } = await import('../src/auth.js');
  const u = (await raw(`insert into users (email,password_hash,role) values ('rec.es@tl-sink.local',$1,'recruiter') returning id`, [await hashPassword(PW)])).rows[0].id;
  await raw(`insert into recruiters (id, user_id, name, email, company_id) values ('r_es',$1,'Rec ES','rec.es@tl-sink.local','co_es')`, [u]);
  await raw(`insert into candidates (id, name, email, phone, education, owner_recruiter_id) values ('c_es','Gadam Rohith Kumar','es@mailbox-teamlink-tests.in','9351700001',$1,'r_es')`, [LONG]);
  const { createApp } = await import('../src/app.js');
  const a = createApp({ logger: { error() {}, log() {} } });
  await new Promise((r) => { server = a.listen(API_PORT, r); });
  rec = makeClient(base); await rec.get('/api/health');
  assert.equal((await rec.post('/api/auth/login', { email: 'rec.es@tl-sink.local', password: PW, role: 'recruiter' })).status, 200);
  assert.ok(LONG.length > 400);
});

const one = async () => (await raw(`select name, title, education from candidates where id='c_es'`)).rows[0];

test('a long education line saves as it is', async () => {
  const r = await rec.put('/api/candidates/c_es', { education: LONG, title: 'Hardware Engineer', name: 'Gadam Rohith Kumar' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await one()).title, 'Hardware Engineer');
});

test('only the changed field is enough', async () => {
  const r = await rec.put('/api/candidates/c_es', { name: 'Rohith Kumar' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const c = await one();
  assert.equal(c.name, 'Rohith Kumar');
  assert.equal(c.education, LONG);
});

test('a refusal names the field the form has to mark', async () => {
  const r = await rec.put('/api/candidates/c_es', { noticePeriod: 'x'.repeat(60) });
  assert.equal(r.status, 400, JSON.stringify(r.body));
  const d = r.body.error ? r.body.error.details : r.body.details;
  assert.ok(d && d.noticePeriod, JSON.stringify(r.body));
});

test('close', async () => {
  await new Promise((r) => server.close(r));
  await dbh.close?.();
  setTimeout(() => process.exit(0), 500).unref();
});
