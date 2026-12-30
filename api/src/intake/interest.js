/**
 * THE STRICT GATE FOR A COMPANY (cPanel) WEBMAIL INBOX.
 *
 * A company inbox holds everything: clients, vendors, newsletters, colleagues forwarding CVs. From such a mailbox an email
 * is imported only when BOTH are true:
 *
 *   1. the sender says, about themselves, that they want a job / are applying / will attend or proceed, and
 *   2. a resume (PDF, DOC or DOCX) is attached.
 *
 * Naukri and Shine emails never come here (they have their own readers), and neither do Gmail / Outlook mailboxes.
 * Plain rules, no AI: the same email always gets the same answer, and the answer is written on the message.
 */
import { extractResumeText } from '../resume/extract.js';
import { IMAP_HOSTS, mailboxSecrets } from './mailbox.js';

const PUBLIC_HOSTS = new Set(Object.values(IMAP_HOSTS));

/** A company's own mail server read over IMAP, not one of the job-board connections. */
export function interestGated(mailbox) {
  if (!mailbox || mailbox.provider !== 'imap' || mailbox.source) return false;
  const host = String((mailbox.config && mailbox.config.host) || mailboxSecrets(mailbox.address, mailbox).host || '').toLowerCase();
  return !PUBLIC_HOSTS.has(host);
}

/** What the sender wrote THIS time: the quoted mail below a reply or a forward is somebody else's words. */
export function ownWords(text) {
  const out = [];
  for (const line of String(text || '').replace(/\r/g, '').split('\n')) {
    if (/^\s*>/.test(line)) continue;
    if (/^\s*-{2,}\s*(original message|forwarded message)/i.test(line)) break;
    if (/^\s*on .{5,120}wrote:\s*$/i.test(line)) break;
    if (/^\s*on (mon|tue|wed|thu|fri|sat|sun|\d).{5,100}$/i.test(line) && /@|<|wrote/i.test(line)) break;
    if (/^\s*from:\s.+(@|<)/i.test(line) && out.join('').trim()) break;
    if (/^\s*_{8,}\s*$/.test(line)) break;
    out.push(line);
  }
  return out.join('\n').trim();
}

const JOB = '(?:job|jobs|position|post|role|opening|openings|vacancy|vacancies|opportunity|opportunities|requirement|interview|profile)';
const NOT_INTERESTED = new RegExp([
  '\\bnot (?:at all )?(?:interested|looking|willing|keen)\\b', '\\bno longer (?:interested|looking|available)\\b',
  '\\b(?:am|i\'m) not (?:able|in a position) to (?:join|attend|proceed|apply)\\b', '\\bwithdraw(?:ing)? my (?:application|candidature)\\b',
  '\\b(?:i )?(?:must |would like to |have to )?decline\\b', '\\b(?:already|recently) (?:joined|got a job|placed)\\b',
  '\\bplease (?:remove|do not send|stop sending)\\b', '\\bunsubscribe me\\b',
].join('|'), 'i');

/* somebody sending OTHER people's CVs */
const ABOUT_OTHERS = new RegExp([
  '\\b(?:profiles|resumes|cvs)\\b[^.\\n]{0,60}\\b(?:for (?:your|the) (?:requirement|opening|position|role|client)|of (?:our |the )?candidates)\\b',
  '\\b(?:find|sharing|share|forwarding|forwarded|sending|attached|attaching)\\b[^.\\n]{0,40}\\b(?:profile|resume|cv)s? of (?!my\\b|mine\\b|myself\\b)',
  '\\bplease find (?:the )?(?:attached )?(?:candidate(?:\'s)?|profiles|resumes|cvs)\\b',
  '\\b(?:my|our) candidates?\\b', '\\bcandidates? for your (?:requirement|opening|client)\\b',
  '\\bwe (?:are|have) (?:a )?(?:recruitment|placement|staffing|consult(?:ancy|ing)|manpower)\\b',
  '\\bvendor empanel', '\\b(?:my|his|her) (?:friend|brother|sister|cousin|relative)(?:\'s)? (?:resume|cv|profile)\\b',
].join('|'), 'i');

const INTEREST = [
  [/\b(?:i am|i'm|iam|am) (?:also |very |really |highly )?interested\b/i, 'says they are interested'],
  [new RegExp(`\\binterested (?:in|for) (?:the |this |your |a |an )?(?:[\\w&/.+-]+ ){0,6}?${JOB}\\b`, 'i'), 'interested in the job'],
  [/\binterested (?:to|in) (?:join|attend|apply|work|proceed)(?:ing)?\b/i, 'interested to join or attend'],
  [/\bi (?:would like|would love|want|wish|am willing|am ready|am keen) to (?:apply|attend|join|proceed|work)\b/i, 'wants to apply or attend'],
  [/\b(?:i am|i'm|iam) (?:applying|writing to apply)\b/i, 'applying'],
  [new RegExp(`\\b(?:application|apply|applying|applied) (?:for|to) (?:the |this |your |a |an )?(?:[\\w&/.+-]+ ){0,6}?${JOB}\\b`, 'i'), 'applying for the job'],
  [/\bjob application\b/i, 'job application'],
  [/\bi (?:will|shall|can) (?:be )?(?:attend|attending|join|joining|come|coming)\b[^.\n]{0,60}\binterview\b/i, 'will attend the interview'],
  [/\b(?:i am|i'm|iam) available (?:for|to attend) (?:the |an |your )?interview\b/i, 'available for interview'],
  [/\bplease (?:consider|review|accept) my (?:application|profile|resume|cv|candidature)\b/i, 'asks to be considered'],
  [new RegExp(`\\b(?:i am|i'm|iam) (?:currently |actively )?(?:looking|searching|seeking) (?:for )?(?:a |an )?(?:[\\w&/.+-]+ ){0,4}?${JOB}\\b`, 'i'), 'looking for a job'],
  [/^\s*(?:(?:hi|hello|dear)[^\n]{0,40}\n\s*)?(?:yes[, .!-]*)?(?:i am )?interested\b/i, 'replied "interested"'],
];
/* short positive replies count only on a reply to a job mail */
const POSITIVE_REPLY = /\b(?:yes|sure|ok(?:ay)?|definitely)\b[\s\S]{0,200}\b(?:resume|cv|attend|join|proceed|interview|available)\b/i;
const JOB_SUBJECT = new RegExp(`\\b(?:${JOB.slice(3, -1)}|hiring|walk.?in|career)\\b`, 'i');
const APPLICATION_SUBJECT = new RegExp(`\\b(?:application for|applying for|job application|application\\s*[-:]|resume for (?:the )?|cv for (?:the )?)`, 'i');

/** Newsletters, adverts, automatic mail. */
function isBulk({ from, subject, raw }) {
  const head = String(raw || '').split(/\r?\n\r?\n/)[0];
  if (/^list-unsubscribe\s*:/im.test(head) || /^precedence\s*:\s*(bulk|list|junk)/im.test(head)) return true;
  if (/^auto-submitted\s*:\s*auto-/im.test(head)) return true;
  if (/^x-spam-flag\s*:\s*yes/im.test(head)) return true;
  if (/(^|[<._-])(no-?reply|do-?not-?reply|mailer-daemon|postmaster|newsletter|marketing|promotions?|offers?)([._+-]|@)/i.test(from || '')) return true;
  return /\b(newsletter|unsubscribe|webinar|% off|discount|limited offer|invoice|quotation|payment|receipt)\b/i.test(subject || '');
}

/**
 * Does the sender say they want the job?
 * @returns {{interested:boolean, why:string}}
 */
export function judgeInterest(message, { fromStaff = false } = {}) {
  const subject = String(message.subject || '');
  const body = ownWords(message.text);
  const words = `${subject}\n${body}`.replace(/[’‘]/g, "'");
  const no = (why) => ({ interested: false, why });

  if (isBulk(message)) return no('marketing, newsletter or automatic email');
  if (fromStaff) return no('sent by our own staff or a recruiter, not by the candidate');
  if (/^\s*(fwd?|fw)\s*:/i.test(subject)) return no('a forwarded email, not the candidate writing');
  if (ABOUT_OTHERS.test(words)) return no('somebody sending other people\'s profiles (recruiter or referral)');
  if (NOT_INTERESTED.test(words)) return no('the sender says they are not interested');

  for (const [re, why] of INTEREST) if (re.test(body.replace(/[’‘]/g, "'")) || re.test(subject)) return { interested: true, why };
  if (APPLICATION_SUBJECT.test(subject)) return { interested: true, why: 'the subject is a job application' };
  if (/^\s*re\s*:/i.test(subject) && JOB_SUBJECT.test(subject) && POSITIVE_REPLY.test(body)) return { interested: true, why: 'positive reply to a job mail' };
  return no('no message saying they are interested or applying');
}

const NOT_A_RESUME = /invoice|quotation|brochure|catalog|price.?list|proposal|receipt|offer.?letter|appointment.?letter|relieving|salary|pay.?slip|aadha?r|pan.?card|certificate|marksheet|memo|agreement|statement/i;
const RESUME_NAME = /resume|bio.?data|curriculum|(^|[^a-z])c\.?v([^a-z]|$)/i;
const SIGNS = [/\b(education|qualification)/i, /\b(experience|employment history|internship)/i, /\bskills?\b/i,
  /\b(career objective|objective|professional summary|profile summary)\b/i, /\b(date of birth|declaration|languages known|marital status)\b/i];

/** Is the file really what its name says? Magic bytes, not the sender's word. */
function realDocument(a) {
  const ext = (String(a.filename || '').toLowerCase().match(/\.(pdf|docx?)$/) || [])[1];
  const b = a.buffer;
  if (!ext || !b || b.length < 8) return false;
  if (ext === 'pdf') return b.subarray(0, 1024).includes('%PDF-');
  const zip = b[0] === 0x50 && b[1] === 0x4b;
  const ole = b.readUInt32BE(0) === 0xd0cf11e0;
  return zip || ole;
}

/** The attachments that are a candidate's resume (PDF / DOC / DOCX). */
export async function resumeFiles(attachments) {
  const out = [];
  for (const a of (attachments || [])) {
    if (!a || !realDocument(a)) continue;
    const name = String(a.filename).replace(/[_-]+/g, ' ');
    if (RESUME_NAME.test(name)) { out.push(a); continue; }
    if (NOT_A_RESUME.test(name)) continue;
    let text = '';
    try { text = (await extractResumeText(a.buffer, a.filename)).text || ''; } catch { /* a scan: not provably a resume */ }
    if (SIGNS.filter((re) => re.test(text)).length >= 2) out.push(a);
  }
  return out;
}

/** The name on the From line, when the resume does not give one. */
export function senderName(from) {
  const m = /^\s*"?([^"<@]{3,80}?)"?\s*</.exec(String(from || ''));
  const n = m ? m[1].trim() : '';
  return /^[\p{L}][\p{L} .']+$/u.test(n) ? n : '';
}
