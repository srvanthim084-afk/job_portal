/**
 * TeamLink Administration > Integrations for the portal's channels (2026-11-23, notify/host-integrations.js).
 *
 * The host (TeamLink, through job-portal-app/embed) registers a loader; for every channel NOT connected in the portal's own
 * integration_channels table the senders use TeamLink's values. Against a real Postgres, a real SMTP server on localhost and a local
 * stand-in for MSG91 / the WhatsApp Cloud API:
 *   - with nothing registered nothing changes (the portal on its own)
 *   - TeamLink's Email / WhatsApp (with its bulk template) / SMS (handed to TeamLink's sender) / AI key are used
 *   - the channels page says "Using TeamLink Administration > Integrations" per channel, with no value
 *   - a channel the portal administrator connected here wins; Disconnect gives the channel back to TeamLink
 *   - TeamLink unreachable: the last values stay; TeamLink with nothing: back to the environment
 *   - no secret in any answer or log line
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { SMTPServer } from 'smtp-server';
import { startTestDb, applyTestEnv, makeClient } from './harness.mjs';

const DB_PORT = 5721;
const API_PORT = 9721;
const MOCK_PORT = 9722;
const SMTP_PORT = 2651;
const PW = 'Host123admin';
const TL_SMTP_PASS = 'teamlink-smtp-secret-7788';
const OWN_SMTP_PASS = 'portal-own-smtp-secret-5566';
const TL_WA_TOKEN = 'EAAG-teamlink-wa-token-112233445566';
const OWN_SMS_KEY = 'portal-own-msg91-key-ABCDEF123456';
const TL_AI_KEY = 'sk-ant-teamlink-ai-key-998877';
const SECRETS = [TL_SMTP_PASS, OWN_SMTP_PASS, TL_WA_TOKEN, OWN_SMS_KEY, TL_AI_KEY];

let dbh, server, mock, smtp, raw, admin, providers, H, config;
const hits = [];
const mails = [];
const relayed = [];
const logged = [];
let hostAnswer = null;   // what the fake TeamLink returns (null = throws)
let loads = 0;

const base = `http://127.0.0.1:${API_PORT}`;
const tlValues = () => ({
  email: { host: '127.0.0.1', port: SMTP_PORT, encryption: 'None', user: 'tlmailer', pass: TL_SMTP_PASS, fromAddress: 'jobs@teamlink.test', fromName: 'TeamLink Jobs' },
  whatsapp: { accessToken: TL_WA_TOKEN, phoneNumberId: '5550001112', businessId: 'WABA1', language: 'en_US', templateBulk: 'tl_general_update', templateOtp: '' },
  sms: { relay: true },
  ai: { apiKey: TL_AI_KEY },
  extra: { notAllowed: 'dropped' },
});

test('boot', async () => {
  for (const k of ['log', 'error', 'warn']) {
    const orig = console[k];
    console[k] = (...a) => { logged.push(a.map(String).join(' ')); return orig.apply(console, a); };
  }
  mock = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      hits.push({ url: req.url, headers: req.headers, body });
      const json = (status, obj) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
      if (req.url.startsWith('/msg91')) return json(200, { type: 'success', message: 'msg91-ref-1' });
      if (req.url.startsWith('/wa/')) return json(200, { messages: [{ id: 'wamid.tl' }] });
      return json(404, {});
    });
  });
  await new Promise((r) => mock.listen(MOCK_PORT, '127.0.0.1', r));
  smtp = new SMTPServer({
    authOptional: false, hideSTARTTLS: true, disabledCommands: ['STARTTLS'],
    onAuth(auth, _s, cb) {
      const ok = (auth.username === 'tlmailer' && auth.password === TL_SMTP_PASS) || (auth.username === 'ownmailer' && auth.password === OWN_SMTP_PASS);
      return ok ? cb(null, { user: auth.username }) : cb(new Error('Invalid login'));
    },
    onData(stream, session, cb) { let d = ''; stream.on('data', (x) => { d += x; }); stream.on('end', () => { mails.push({ user: session.user, data: d }); cb(); }); },
  });
  await new Promise((r) => smtp.listen(SMTP_PORT, '127.0.0.1', r));

  dbh = await startTestDb(DB_PORT);
  applyTestEnv(dbh.url, {
    PUBLIC_ORIGIN: base, DISABLE_BACKGROUND_WORK: 'true',
    INTEGRATION_SECRET_KEY: 'test-only-integration-secret-key-000000000',
    MSG91_API_URL: `http://127.0.0.1:${MOCK_PORT}/msg91/flow`,
    WHATSAPP_API_URL: `http://127.0.0.1:${MOCK_PORT}/wa`,
    OUTBOUND_ALLOWLIST: '',
    EMAIL_API_KEY: '', EMAIL_SMTP_HOST: '', EMAIL_SMTP_USER: '', EMAIL_SMTP_PASS: '', EMAIL_FROM: '',
    EMAILJS_SERVICE_ID: '', EMAILJS_TEMPLATE_ID: '', EMAILJS_PUBLIC_KEY: '', EMAILJS_PRIVATE_KEY: '',
    SMS_API_KEY: '', SMS_API_URL: '', WHATSAPP_API_KEY: '', WHATSAPP_PHONE_ID: '', AI_API_KEY: '',
  });
  raw = (sql, params) => dbh.db.query(sql, params);
  const { hashPassword } = await import('../src/auth.js');
  const hash = await hashPassword(PW);
  const u = (await raw(`insert into users (email,password_hash,role) values ($1,$2,'admin') returning id`, ['admin.host@tl-sink.local', hash])).rows[0].id;
  await raw(`insert into admins (id, name, email, user_id) values ('adm_host','Super Admin','admin.host@tl-sink.local',$1)`, [u]);
  const { createApp } = await import('../src/app.js');
  ({ providers } = await import('../src/notify/providers.js'));
  ({ config } = await import('../src/config.js'));
  H = await import('../src/notify/host-integrations.js');
  const app = createApp({ logger: { error() {}, log() {} } });
  await new Promise((r) => { server = app.listen(API_PORT, r); });
  admin = makeClient(base);
  await admin.get('/api/health');
  const r = await admin.post('/api/auth/login', { email: 'admin.host@tl-sink.local', password: PW, role: 'admin' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
});

const view = async () => {
  const r = await admin.get('/api/admin/integration-channels');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  for (const s of SECRETS) assert.doesNotMatch(JSON.stringify(r.body), new RegExp(s), 'a secret came back');
  return { body: r.body, by: Object.fromEntries(r.body.channels.map((c) => [c.channel, c])) };
};

test('nothing registered: the portal on its own is unchanged', async () => {
  const { body, by } = await view();
  assert.equal(body.teamlink.available, false);
  for (const c of Object.values(by)) { assert.equal(c.usingTeamlink, false); assert.equal(c.mode, 'Demo'); assert.equal(c.usingTeamlinkLabel, null); }
  assert.equal(providers.email.configured(), false);
  assert.equal(providers.sms.configured(), false);
  assert.equal(providers.whatsapp.configured(), false);
  assert.equal(await H.refreshHostIntegrations({ force: true }), false);
});

test('registered: TeamLink\'s Email, WhatsApp, SMS and AI key are used for the channels not connected here', async () => {
  hostAnswer = tlValues();
  H.useHostIntegrations({
    load: async () => { loads += 1; if (!hostAnswer) throw new Error('TeamLink answered 503'); return hostAnswer; },
    sendSms: async (args) => { relayed.push(args); return { status: 'sent', provider: 'teamlink-sms', ref: 'tl-sms-1' }; },
  });
  await H.refreshHostIntegrations({ force: true });
  await new Promise((r) => setTimeout(r, 50));

  assert.equal(providers.email.configured(), true);
  const e = await providers.email.send({ to: 'candidate@mailbox.in', subject: 'Interview invitation', text: 'Hello' });
  assert.equal(e.status, 'sent', JSON.stringify(e));
  const m = mails[mails.length - 1];
  assert.equal(m.user, 'tlmailer', 'TeamLink\'s SMTP login');
  assert.match(m.data, /From: "?TeamLink Jobs"? <jobs@teamlink\.test>/);

  assert.equal(providers.whatsapp.configured(), true);
  const w = await providers.whatsapp.send({ to: '919876543210', text: 'Your interview is tomorrow', purpose: 'bulk' });
  assert.equal(w.status, 'sent', JSON.stringify(w));
  const wh = hits[hits.length - 1];
  assert.equal(wh.url, '/wa/5550001112/messages');
  assert.equal(wh.headers.authorization, `Bearer ${TL_WA_TOKEN}`);
  const wb = JSON.parse(wh.body);
  assert.equal(wb.type, 'template');
  assert.equal(wb.template.name, 'tl_general_update', 'TeamLink\'s bulk / general template');
  assert.equal(wb.template.language.code, 'en_US');
  assert.equal(wb.template.components[0].parameters[0].text, 'Your interview is tomorrow');

  assert.equal(providers.sms.configured(), true);
  const s = await providers.sms.send({ to: '9876543210', text: 'Your interview is tomorrow', purpose: 'bulk' });
  assert.equal(s.status, 'sent', JSON.stringify(s));
  assert.equal(relayed.length, 1, 'handed to TeamLink\'s SMS sender');
  assert.equal(relayed[0].to, '9876543210');

  assert.equal(config.aiApiKey, TL_AI_KEY, 'the portal had no AI key of its own');
  assert.equal(H.hostValues().extra, undefined, 'only the known fields are kept');
});

test('the channels page says "Using TeamLink Administration > Integrations" per channel, without a value', async () => {
  const { body, by } = await view();
  assert.equal(body.teamlink.available, true);
  assert.equal(body.teamlink.ai, true);
  for (const k of ['email', 'sms', 'whatsapp']) {
    assert.equal(by[k].connected, false);
    assert.equal(by[k].status, 'Not Connected');
    assert.equal(by[k].usingTeamlink, true, k);
    assert.equal(by[k].usingTeamlinkLabel, 'Using TeamLink Administration > Integrations');
    assert.equal(by[k].mode, 'Live');
    assert.equal(by[k].usingEnvironment, false);
    assert.equal(by[k].secrets[by[k].secretField].saved, false, 'nothing is saved in the portal');
  }
  assert.equal((await raw(`select count(*)::int n from integration_channels`)).rows[0].n, 0, 'nothing of TeamLink\'s is written to the portal\'s database');
});

test('a channel the portal administrator connected here wins; Disconnect gives it back to TeamLink', async () => {
  let r = await admin.put('/api/admin/integration-channels/email', {
    config: { host: '127.0.0.1', port: String(SMTP_PORT), fromAddress: 'hr@portal-own.test', username: 'ownmailer', encryption: 'None', fromName: 'Portal HR' },
    secrets: { password: OWN_SMTP_PASS } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.channel.usingTeamlink, false);
  const e = await providers.email.send({ to: 'candidate@mailbox.in', subject: 'Offer', text: 'Hello' });
  assert.equal(e.status, 'sent', JSON.stringify(e));
  assert.equal(mails[mails.length - 1].user, 'ownmailer', 'the portal\'s own SMTP');
  assert.match(mails[mails.length - 1].data, /From: "?Portal HR"? <hr@portal-own\.test>/);

  r = await admin.put('/api/admin/integration-channels/sms', { config: { provider: 'MSG91', senderId: 'PORTAL', dltBulk: 'tpl_bulk_own' }, secrets: { apiKey: OWN_SMS_KEY } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const before = relayed.length;
  const s = await providers.sms.send({ to: '9876543210', text: 'Hello', purpose: 'bulk' });
  assert.equal(s.status, 'sent', JSON.stringify(s));
  assert.equal(relayed.length, before, 'not handed to TeamLink');
  assert.ok(hits[hits.length - 1].url.startsWith('/msg91'), 'the portal\'s own MSG91');
  assert.equal(H.hostSmsActive(), false);

  // a refresh from TeamLink does not take the connected channels back
  await H.refreshHostIntegrations({ force: true });
  const { by } = await view();
  assert.equal(by.email.usingTeamlink, false); assert.equal(by.email.connected, true);
  assert.equal(by.sms.usingTeamlink, false); assert.equal(by.sms.connected, true);
  assert.equal(by.whatsapp.usingTeamlink, true, 'WhatsApp is still TeamLink\'s');
  assert.equal(config.smtpUser, 'ownmailer');

  r = await admin.post('/api/admin/integration-channels/email/disconnect', {});
  assert.equal(r.body.channel.usingTeamlink, true, 'back to TeamLink, not to "nothing"');
  assert.equal(r.body.channel.mode, 'Live');
  const e2 = await providers.email.send({ to: 'candidate@mailbox.in', subject: 'Back', text: 'Hello' });
  assert.equal(e2.status, 'sent', JSON.stringify(e2));
  assert.equal(mails[mails.length - 1].user, 'tlmailer');
  await admin.post('/api/admin/integration-channels/sms/disconnect', {});
  assert.equal(H.hostSmsActive(), true);
});

test('values are asked for at send time at most once a minute; TeamLink changes reach the next send', async () => {
  const n = loads;
  await providers.email.send({ to: 'candidate@mailbox.in', subject: 'a', text: 'b' });
  await providers.whatsapp.send({ to: '919876543210', text: 'x' });
  assert.equal(loads, n, 'cached: no second ask within the minute');
  hostAnswer = { ...tlValues(), whatsapp: { ...tlValues().whatsapp, phoneNumberId: '5550009999' } };
  await H.refreshHostIntegrations({ force: true });
  await providers.whatsapp.send({ to: '919876543210', text: 'x' });
  assert.equal(hits[hits.length - 1].url, '/wa/5550009999/messages', 'the new number');
});

test('TeamLink unreachable: the last values stay; TeamLink with nothing: back to the environment', async () => {
  hostAnswer = null;
  await H.refreshHostIntegrations({ force: true });
  assert.equal(providers.email.configured(), true, 'kept for a while');
  assert.match(H.hostLastError(), /503/);
  hostAnswer = {};
  await H.refreshHostIntegrations({ force: true });
  assert.equal(providers.email.configured(), false);
  assert.equal(providers.whatsapp.configured(), false);
  assert.equal(providers.sms.configured(), false);
  assert.equal(config.aiApiKey, '', 'the AI key went away with it');
  const { by } = await view();
  for (const c of Object.values(by)) assert.equal(c.usingTeamlink, false);
  H.useHostIntegrations(null);
});

test('no secret in any log line', async () => {
  const text = logged.join('\n');
  for (const s of SECRETS) assert.doesNotMatch(text, new RegExp(s));
});

test('shutdown', async () => {
  await new Promise((r) => server.close(r));
  const { stopBackgroundWork } = await import('../src/app.js');
  stopBackgroundWork();
  const { closePool } = await import('../src/db.js');
  await closePool();
  await dbh.stop?.();
  await new Promise((r) => mock.close(r));
  await new Promise((r) => smtp.close(r));
});
