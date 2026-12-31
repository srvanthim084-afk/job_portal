/**
 * Shine's "Email Response" - one candidate, with their CV attached.
 *
 * This is the format that had never been seen. The shapes in source.js
 * were written from Shine's documentation and marked `verified: false`
 * for months because no Shine message had ever arrived in the mailbox.
 * Seventeen of them had, in fact, been arriving all along - from
 * recruiters@alerts.shine.com, with subjects like "Email Response-Hiring
 * for Radiologist" - and every one was recorded as "No candidate name
 * could be read from this email".
 *
 * WHAT THE EMAIL ACTUALLY LOOKS LIKE:
 *
 *     You have received an email response for Hiring for Radiologist.
 *     The candidate profile is detailed below:
 *     S                              <- an avatar initial, not a name
 *     Rahul Pandey
 *     Ct & Mri Technician
 *     Bhopal
 *     Experience: 3 Yrs 0 Month
 *     Desired Location: Not Mentioned
 *     Education: PG Diploma, Radiology, MAAN College...
 *     Skills: ct scan operations,mri safety screening,...more
 *
 * Three bare lines - name, title, city - with no labels at all, then
 * four labelled ones. The labelled-block reader finds the last four and
 * no name, because the name is not labelled anywhere in the message.
 *
 * THE INITIAL IS THE TRAP. "S" sits where a name would be, and taking
 * the first line after the heading would have imported a candidate
 * called S. It is skipped by length rather than by position, because a
 * position breaks the first time Shine changes the layout.
 *
 * The contact details are not in the message - Shine keeps them behind a
 * login, as Naukri does - but the ATTACHED CV has them, and it is read
 * before the candidate is created.
 */

import { bodyOf } from './mime.js';

const clean = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();

/**
 * Shine's several ways of writing "this field is empty".
 *
 * "Not Mentioned" for a location and the literal word "None" for a job
 * title - and the second one is worth naming, because two of the real
 * responses have it. Shine's own attachment is named "Amit arvind sonar -
 * Job Title Blank - 0 Yr 0 Month.pdf", so Shine agrees the field is
 * blank; only the body says "None". Storing that puts a candidate whose
 * designation reads None in front of a recruiter.
 */
const blank = (v) => (/^(not mentioned|none|n\/?a|-+)$/i.test(clean(v)) ? '' : clean(v));

/**
 * Is this a Shine response?
 *
 * The sender is the strongest signal and the hardest to fake. A
 * forwarded one keeps the wording, so the body is the fallback - both
 * sentences, not one, because "new application" alone appears in plenty
 * of mail that is not this.
 */
export function looksLikeShine(message = {}) {
  const from = String(message.from || '').toLowerCase();
  const text = String(message.text || message.raw || '');
  if (/@(alerts\.)?shine\.com|@my\.shine\.com/i.test(from)) return true;
  return /you have received an email response/i.test(text)
    && /candidate profile is detailed below/i.test(text);
}

/** "Label: value" on one line. */
function labelled(lines, label) {
  const re = new RegExp(`^${label}\\s*:\\s*(.+)$`, 'i');
  for (const l of lines) {
    const m = re.exec(l);
    if (m) return clean(m[1]);
  }
  return '';
}

/*
 * SHINE'S "EMAIL CAMPAIGN" RESPONSE (2026-12-30, HR's mailbox: 97 of 100 waiting with no name):
 *
 *     Hi <account>, you just received an application for your email campaign
 *     Urgent | Hiring For Hr Recruiter- Walk In Drive
 *     VV                       <- avatar initials
 *     Vadlakunda Vennela
 *
 * The name is the first line of the candidate's card, after the campaign's title. Only that line is trusted: when it does not read
 * like a person's name the message still waits for a human. The rest comes from the labelled lines and the attached CV.
 */
const squash = (v) => clean(v).toLowerCase().replace(/[^a-z0-9]+/g, '');
function personName(line) {
  let l = clean(line);
  const lead = /^([A-Z]{1,2})\s+(.+)$/.exec(l);             // initials on the same line as the name
  if (lead && lead[2].split(' ').map((w) => w[0]).join('').toUpperCase().startsWith(lead[1])) l = lead[2];
  if (!/^[A-Za-z][A-Za-z .'-]{1,59}$/.test(l) || l.split(' ').length > 5) return '';
  if (/\b(resume|profile|view|download|experience|education|skills|location|shine|application|candidate|apply)\b/i.test(l)) return '';
  return l;
}
/*
 * THE CAMPAIGN CARD HAS NO LABELS (2026-12-31, seen in the real mails): under the name, "15 Yrs 9 Month", "Rs 3.5 Lakh / Yr", the
 * city, then "Education" (degree line, college line, ...) and "Key skills" (one a line), ending at "Applied". There is no email
 * address or phone number anywhere in it; those come only from an attached CV.
 */
function campaignCard(lines) {
  const stop = lines.findIndex((l) => /^(applied|updated|view resume|view profile)$/i.test(l));
  const body = stop < 0 ? lines : lines.slice(0, stop);
  const at = body.findIndex((l) => /^\d{1,2}\s*Yrs?\s+\d{1,2}\s*Months?$/i.test(l));
  if (at < 0) return {};
  const [, y, m] = /^(\d{1,2})\s*Yrs?\s+(\d{1,2})/i.exec(body[at]);
  const head = (l) => /^(education|key skills)$/i.test(l);
  let next = at + 1;
  let salary = '';
  if (/^(rs\.?|₹)\s.*\/\s*yr$/i.test(body[next] || '')) { salary = /[1-9]/.test(body[next]) ? body[next] : ''; next += 1; }
  const location = body[next] && !head(body[next]) ? blank(body[next]) : '';
  const section = (name) => {
    const from = body.findIndex((l, i) => i > at && l.toLowerCase() === name);
    if (from < 0) return [];
    const rest = body.slice(from + 1);
    const to = rest.findIndex(head);
    return (to < 0 ? rest : rest.slice(0, to)).filter((l) => l !== '&nbsp;' && blank(l));
  };
  const edu = section('education');
  const education = [];
  for (let i = 0; i < edu.length; i += 2) education.push(edu[i + 1] ? `${edu[i]} - ${edu[i + 1]}` : edu[i]);
  return {
    experience: body[at],
    expYears: Math.round((Number(y) + Number(m) / 12) * 10) / 10,
    currentCtc: salary,
    location,
    education: education.join('; ').replace(/&amp;/g, '&').slice(0, 500),
    skills: section('key skills').slice(0, 40),
  };
}

/* The card's boxes sit side by side ("15 Yrs 9 MonthRs 0 / YrJalandhar" in the plain text), so it is read from the HTML, one
   box a line. */
function cardLines(message, lines) {
  const html = message.raw ? (bodyOf(message.raw) || {}).html : '';
  if (!html) return lines;
  return String(html).replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, '\n')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').split('\n').map(clean).filter(Boolean);
}

function parseCampaign(lines, appliedRole, message) {
  const start = lines.findIndex((l) => /received an application for your email campaign/i.test(l));
  if (start < 0 || !appliedRole) return null;
  const role = squash(appliedRole);
  const card = lines.slice(start + 1, start + 10)
    .filter((l) => !/^[A-Za-z]{1,2}$/.test(l) && !(squash(l) && role.includes(squash(l))));
  const name = personName(card[0]);
  if (!name) return null;
  const boxes = cardLines(message, lines);
  const seen = campaignCard(boxes.slice(boxes.findIndex((l) => /received an application for your email campaign/i.test(l)) + 1));
  const skills = labelled(lines, 'skills').replace(/\.\.\.\s*more$/i, '').split(/[,|]/).map(clean).filter(Boolean).slice(0, 40);
  return {
    name,
    title: '',
    location: blank(labelled(lines, 'location') || labelled(lines, 'current location')) || seen.location || '',
    appliedRole,
    experience: blank(labelled(lines, 'experience')) || seen.experience || '',
    expYears: seen.expYears || null,
    currentCtc: seen.currentCtc || '',
    preferredLocation: blank(labelled(lines, 'desired location')),
    education: blank(labelled(lines, 'education')) || seen.education || '',
    skills: skills.length ? skills : (seen.skills || []),
  };
}

/**
 * Read one Shine response.
 *
 * @returns {{ name, title, location, appliedRole, experience,
 *             preferredLocation, education, skills[] }|null}
 */
export function parseShine(message = {}) {
  const lines = String(message.text || '')
    .split('\n').map(clean).filter(Boolean);
  if (!lines.length) return null;

  /*
   * The role, from the sentence that states it.
   *
   * READ ACROSS THE LINE BREAKS, not line by line. "You have received an
   * email response for Hiring for an OBGY Consultant." arrives wrapped,
   * and reading one line at a time returned the role as "an OBGY" -
   * which is not a job, and would have been matched against the open
   * requirements as though it were.
   *
   * It is bounded by the sentence that follows rather than by a full
   * stop: plenty of these titles contain one ("M.D Radio-Diagnosis"),
   * and stopping at the first period truncates them.
   */
  const flat = lines.join(' ');
  let appliedRole = '';
  const said = /you have received an email response for\s+(?:hiring for\s+)?([\s\S]*?)\s*\.?\s*(?:the candidate profile|$)/i
    .exec(flat);
  if (said) appliedRole = clean(said[1]);

  /*
   * The subject is the fallback - "Email Response-Hiring for Radiologist"
   * - for a forward whose body was trimmed.
   */
  if (!appliedRole) {
    const m = /email\s*response\s*-\s*(?:hiring for\s+)?(.+)$/i.exec(String(message.subject || ''));
    if (m) appliedRole = clean(m[1]);
  }
  // A leading article is Shine's phrasing, not part of the job title.
  appliedRole = appliedRole.replace(/^(an?|the)\s+/i, '');

  const at = lines.findIndex((l) => /candidate profile is detailed below/i.test(l));
  if (at < 0) return parseCampaign(lines, appliedRole, message);

  /*
   * The three unlabelled lines after the heading, skipping the avatar
   * initial and stopping at the first labelled line.
   */
  const bare = [];
  for (let i = at + 1; i < lines.length && bare.length < 3; i++) {
    const l = lines[i];
    if (/^[A-Za-z]{1,2}$/.test(l)) continue;             // the avatar
    if (/^[a-z ]+:\s/i.test(l)) break;                   // a labelled line
    if (/^(experience|education|skills|desired location|update)\b/i.test(l)) break;
    bare.push(l);
  }
  const name = bare[0] || '';
  if (!name || name.length < 2) return null;

  const skills = labelled(lines, 'skills')
    .replace(/\.\.\.\s*more$/i, '')                      // Shine truncates the list
    .split(/[,|]/).map(clean).filter(Boolean).slice(0, 40);

  return {
    name,
    title: blank(bare[1] || ''),
    location: blank(bare[2] || ''),
    appliedRole,
    experience: blank(labelled(lines, 'experience')),
    preferredLocation: blank(labelled(lines, 'desired location')),
    education: blank(labelled(lines, 'education')),
    skills,
  };
}
