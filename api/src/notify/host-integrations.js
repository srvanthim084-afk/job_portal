/**
 * The host's own Integrations, for a channel the portal has NOT connected itself (2026-11-23).
 *
 * The portal runs next to TeamLink (TeamLink starts it, job-portal-app/embed). TeamLink's administrator has already filled in
 * Email (SMTP), WhatsApp Business, the SMS gateway and the AI key under "TeamLink Administration > Integrations". The host
 * registers a loader here (useHostIntegrations); the channel overlay (channel-config.js loadChannelOverlay) lays those values
 * over the environment for every channel that is NOT connected in the portal's own integration_channels table:
 *
 *   environment  <  TeamLink's Integrations  <  a channel the portal administrator connected here (always wins)
 *   AI key:      TeamLink's AI key only when the portal's own AI_API_KEY is empty.
 *
 * SMS: TeamLink's gateway (SMS Push Platform) is one the portal cannot speak, so the host gives a `sendSms` function instead of a
 * key and the portal's SMS sender hands each message to it (TeamLink sends it with its own DLT templates and opt-out list).
 *
 * VALUES live in this process's memory only: never written to the database or disk, never logged, never in an API answer.
 * A page is told only "in use" (channelInUse). Refreshed at send time (at most once a minute) and by a minute timer; when the
 * host cannot be reached the last values are kept for 15 minutes, then the environment applies again.
 *
 * Without a registered loader (the portal on its own, its tests) nothing here does anything.
 */

import { createHash } from 'node:crypto';

export const HOST_LABEL = 'TeamLink Administration > Integrations';

const TTL_MS = 60_000;
const STALE_MS = 15 * 60_000;

let loader = null;            // async () => ({ email?, whatsapp?, sms?, ai? })
let smsSender = null;         // async ({ to, text, purpose, vars }) => provider result
let values = {};              // the last good answer, in memory only
let askedAt = 0;
let goodAt = 0;
let busy = null;
let timer = null;
let lastError = null;
let fingerprint = '';
const fp = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const applyHooks = new Set(); // the overlay, re-applied when the values change

const own = { email: false, sms: false, whatsapp: false };
const inUse = { email: false, sms: false, whatsapp: false, ai: false };

const str = (v, max = 4000) => (v == null ? '' : String(v).trim().slice(0, max));

/** Only the fields the overlay knows, as strings. Anything else the host sends is dropped. */
export function cleanHostValues(v) {
  const src = v && typeof v === 'object' ? v : {};
  const out = {};
  const e = src.email;
  if (e && typeof e === 'object' && str(e.host) && str(e.fromAddress)) {
    const port = Number(e.port);
    const enc = String(e.encryption || '').toUpperCase();
    out.email = {
      host: str(e.host, 253), port: Number.isInteger(port) && port > 0 && port < 65536 ? port : 465,
      encryption: enc === 'STARTTLS' ? 'STARTTLS' : enc === 'NONE' ? 'None' : 'SSL',
      user: str(e.user, 254), pass: e.pass == null ? '' : String(e.pass).slice(0, 4000),
      fromAddress: str(e.fromAddress, 254), fromName: str(e.fromName, 120),
    };
  }
  const w = src.whatsapp;
  if (w && typeof w === 'object' && str(w.accessToken) && /^\d{5,24}$/.test(str(w.phoneNumberId))) {
    out.whatsapp = {
      accessToken: str(w.accessToken), phoneNumberId: str(w.phoneNumberId, 24), businessId: str(w.businessId, 60),
      language: str(w.language, 12) || 'en', namespace: str(w.namespace, 80),
      templateBulk: str(w.templateBulk, 120), templateAgreement: str(w.templateAgreement, 120), templateOtp: str(w.templateOtp, 120),
    };
  }
  if (src.sms && typeof src.sms === 'object' && src.sms.relay === true) out.sms = { relay: true };
  if (src.ai && typeof src.ai === 'object' && str(src.ai.apiKey)) out.ai = { apiKey: str(src.ai.apiKey) };
  return out;
}

const changed = () => { for (const fn of applyHooks) { try { fn(); } catch { /* the overlay logs its own trouble */ } } };

/** The overlay asks to be re-applied when the host's values change (channel-config.js). */
export function onHostValues(fn) { if (typeof fn === 'function') applyHooks.add(fn); }

/**
 * The host registers how to read its Integrations.  { load: async () => values, sendSms?: async (args) => result }
 * Pass null to switch the bridge off again.
 */
export function useHostIntegrations(source) {
  loader = source && typeof source.load === 'function' ? source.load : null;
  smsSender = source && typeof source.sendSms === 'function' ? source.sendSms : null;
  askedAt = 0;
  if (!loader) { values = {}; goodAt = 0; fingerprint = fp(values); changed(); }
  if (loader && !timer && !/^(1|true)$/i.test(String(process.env.DISABLE_BACKGROUND_WORK || ''))) {
    timer = setInterval(() => { refreshHostIntegrations().catch(() => {}); }, TTL_MS);
    if (timer.unref) timer.unref();
  }
  if (!loader && timer) { clearInterval(timer); timer = null; }
}

/** The host handed one channel's values itself (its older push doors). Same rules as a load. */
export function setHostValues(channel, v) {
  const next = { ...values };
  const one = cleanHostValues({ [channel]: v })[channel];
  if (one) next[channel] = one; else delete next[channel];
  values = next;
  goodAt = Date.now();
  fingerprint = fp(values);
  changed();
}

/** Ask the host again (at most once a minute unless forced). Never throws; the values are never logged. */
export async function refreshHostIntegrations({ force = false } = {}) {
  if (!loader) return false;
  if (!force && Date.now() - askedAt < TTL_MS) return true;
  if (busy) return busy;
  askedAt = Date.now();
  busy = (async () => {
    try {
      values = cleanHostValues(await loader());
      goodAt = Date.now();
      lastError = null;
    } catch (err) {
      lastError = String((err && err.message) || err).slice(0, 160);
      console.error('[channels] TeamLink Integrations could not be read:', lastError);
      if (Date.now() - goodAt > STALE_MS) values = {};
    }
    /* the senders are laid again only when something changed (a new SMTP connection every minute would be wasted) */
    const now = fp(values);
    if (now !== fingerprint) { fingerprint = now; changed(); }
    return true;
  })().finally(() => { busy = null; });
  return busy;
}

/** The values for the overlay. Internal: never put this in an answer. */
export const hostValues = () => values;

/* ---- what the overlay found, for the senders and the settings page ---- */
export function markOwnChannels(map) { for (const k of Object.keys(own)) own[k] = !!(map && map[k]); }
export function markInUse(map) { for (const k of Object.keys(inUse)) inUse[k] = !!(map && map[k]); }
export const channelInUse = (channel) => !!inUse[channel];
export const ownChannelConnected = (channel) => !!own[channel];
export const hostRegistered = () => !!loader;
export const hostLastError = () => lastError;

/** SMS through the host: only while the portal's own SMS channel is not connected and the host's gateway is ready. */
export const hostSmsActive = () => !!(smsSender && values.sms && values.sms.relay && !own.sms);
export async function sendSmsViaHost(args) {
  if (!smsSender) return { status: 'not_configured', provider: 'teamlink-sms', error: 'TeamLink SMS is not available' };
  try { return await smsSender(args); } catch (err) {
    return { status: 'failed', provider: 'teamlink-sms', error: String((err && err.message) || err).slice(0, 300) };
  }
}
