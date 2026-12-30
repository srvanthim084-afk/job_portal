/* 0188: company webmail imports an email only when the sender shows interest AND attaches a resume. Fake IMAP server, real database. */
import test from 'node:test';
import assert from 'node:assert/strict';
import tls from 'node:tls';
import { readFileSync } from 'node:fs';
import { startTestDb, applyTestEnv, makeClient } from './harness.mjs';

const DB_PORT = 5473; const API_PORT = 9993; const IMAP_PORT = 9873;
const BOX = 'careers@tl-interest-test.in'; const PASS = 'box pass 123';
const KEY = readFileSync(new URL('./fixtures/fake-imap-key.pem', import.meta.url));
const CERT = readFileSync(new URL('./fixtures/fake-imap-cert.pem', import.meta.url));

/* a one-page PDF with real text */
function pdf(lines) {
  const stream = `BT /F1 11 Tf 40 780 Td 14 TL ${lines.map((l) => `(${l.replace(/[()\\]/g, ' ')}) Tj T*`).join(' ')} ET`;
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n'; const at = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
const cv = (name, mail, phone) => pdf([name, `Email: ${mail}`, `Mobile: ${phone}`, 'Current Location: Hyderabad', 'Professional Experience',
  'Staff Nurse at City Hospital, 3 years', 'Education', 'B.Sc Nursing, 2021', 'Skills', 'Patient Care, ICU, Injections']);

let n = 0;
function mail({ from, subject, body, files = [], headers = [] }) {
  n += 1;
  const head = [`Message-ID: <i${n}@mail.test>`, `From: ${from}`, `To: ${BOX}`, `Subject: ${subject}`, `Date: ${new Date().toUTCString()}`, 'MIME-Version: 1.0', ...headers];
  if (!files.length) return [...head, 'Content-Type: text/plain; charset=utf-8', '', body, ''].join('\r\n');
  const parts = files.flatMap((f) => ['--zz', `Content-Type: application/octet-stream; name="${f.name}"`, 'Content-Transfer-Encoding: base64',
    `Content-Disposition: attachment; filename="${f.name}"`, '', f.bytes.toString('base64').replace(/.{76}/g, '$&\r\n')]);
  return [...head, 'Content-Type: multipart/mixed; boundary="zz"', '', '--zz', 'Content-Type: text/plain; charset=utf-8', '', body, ...parts, '--zz--', ''].join('\r\n');
}
const who = (name, i) => ({ name, from: `${name} <${name.toLowerCase().replace(/ /g, '.')}@cand-interest.in>`, mail: `${name.toLowerCase().replace(/ /g, '.')}@cand-interest.in`, phone: `98480${String(10000 + i)}` });
const resume = (p) => ({ name: `${p.name.replace(/ /g, '_')}_Resume.pdf`, bytes: cv(p.name, p.mail, p.phone) });

const good = [who('Anil Kumar', 1), who('Bindu Sree', 2), who('Charan Raj', 3), who('Deepa Rani', 4)];
const bad = ['Eswar Rao', 'Farha Begum', 'Gopi Chand', 'Harika Devi', 'Imran Khan', 'Jyothi Lakshmi', 'Kiran Babu', 'Lavanya Sai', 'Mahesh Yadav', 'Naga Sai']
  .map((x, i) => who(x, 20 + i));
const [e, f, g, h, i, j, k, l, m, o] = bad;

const messages = [
  mail({ from: good[0].from, subject: 'Application for Staff Nurse', body: 'Dear Sir,\nPlease find my resume attached.', files: [resume(good[0])] }),
  mail({ from: good[1].from, subject: 'Staff Nurse', body: 'Hello, I am very interested in the Staff Nurse position. My CV is attached.', files: [resume(good[1])] }),
  mail({ from: good[2].from, subject: 'Re: Interview for Staff Nurse opening', body: 'Yes sir, I will attend the interview. Resume attached.\n\nOn Tue, 29 Dec HR wrote:\n> Are you interested?', files: [resume(good[2])] }),
  mail({ from: good[3].from, subject: 'Vacancy', body: 'I want to apply for the Staff Nurse job. Attaching my biodata.', files: [resume(good[3]), { name: 'holiday_photo.jpg', bytes: Buffer.from('not a resume at all') }] }),
  // the same candidate again
  mail({ from: good[0].from, subject: 'Application for Staff Nurse', body: 'I am interested, sending again.', files: [resume(good[0])] }),
  // must all be skipped
  mail({ from: e.from, subject: 'Details', body: 'PFA.', files: [resume(e)] }),
  mail({ from: f.from, subject: 'Application for Staff Nurse', body: 'I am interested in the job.' }),
  mail({ from: g.from, subject: 'Great careers newsletter', body: 'Apply for jobs today! I am interested.', files: [resume(g)], headers: ['List-Unsubscribe: <mailto:x@y.com>'] }),
  mail({ from: h.from, subject: 'Enquiry', body: 'What are your service charges for hospitals? Sharing our brochure.', files: [{ name: 'company_brochure.pdf', bytes: pdf(['Our services', 'Price list']) }] }),
  mail({ from: i.from, subject: 'Profiles for your requirement', body: 'Please find the profiles of our candidates for your requirement. They are interested in the job.', files: [resume(i)] }),
  mail({ from: j.from, subject: 'Re: Staff Nurse opening', body: 'Sorry, I am not interested in this job.', files: [resume(j)] }),
  mail({ from: k.from, subject: 'Application for Staff Nurse', body: 'I am interested.', files: [{ name: 'invoice_221.pdf', bytes: pdf(['Invoice', 'Amount 5000']) }] }),
  mail({ from: l.from, subject: 'Application for Staff Nurse', body: 'I am interested.', files: [{ name: 'my_resume.pdf', bytes: Buffer.from('<html>not a pdf</html>') }] }),
  mail({ from: m.from, subject: 'Fwd: Application for Staff Nurse', body: 'See below.', files: [resume(m)] }),
  mail({ from: o.from, subject: 'Meeting tomorrow', body: 'Can we meet at 5? Attaching the agenda.\n\n-----Original Message-----\nI am interested in the job', files: [resume(o)] }),
  // Naukri's own mail in the same box is handled as before
  mail({ from: 'Naukri <jobsapply@naukri.com>', subject: 'New application received for Staff Nurse', body: 'Source: Naukri\r\n\r\nCandidate Name: Padma Priya\r\nCandidate Email: padma.priya@cand-interest.in\r\nMobile: 9848077777\r\nApplied Role: Staff Nurse' }),
];

function imap() {
  return tls.createServer({ key: KEY, cert: CERT }, (s) => {
    let buf = ''; s.setEncoding('latin1'); s.on('error', () => {});
    s.write('* OK ready\r\n');
    s.on('data', (d) => {
      buf += d; let at;
      while ((at = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, at); buf = buf.slice(at + 2);
        const [tag, cmd, num] = line.split(' ');
        if (cmd === 'LOGIN' && !line.includes(`"${PASS}"`)) { s.write(`${tag} NO [AUTHENTICATIONFAILED]\r\n`); continue; }
        if (cmd === 'SEARCH') s.write(`* SEARCH ${messages.map((_, x) => x + 1).join(' ')}\r\n`);
        if (cmd === 'FETCH') {
          let msg = messages[Number(num) - 1];
          if (/HEADER\.FIELDS/.test(line)) msg = `${/^Message-ID:[^\r\n]*/m.exec(msg)[0]}\r\n\r\n`;
          s.write(`* ${num} FETCH (BODY[] {${msg.length}}\r\n${msg})\r\n`);
        }
        s.write(`${tag} OK done\r\n`);
      }
    });
  });
}

let dbh; let server; let mailServer; let raw; let admin;
test('boot', async () => {
  dbh = await startTestDb(DB_PORT);
  mailServer = imap(); await new Promise((r) => mailServer.listen(IMAP_PORT, '127.0.0.1', r));
  applyTestEnv(dbh.url, { DISABLE_BACKGROUND_WORK: 'true', AI_API_KEY: '', MAILBOX_TLS_INSECURE: 'true',
    INTEGRATION_SECRET_KEY: 'test-integration-key-webmail-interest', EMAIL_API_KEY: '', SMS_API_KEY: '', WHATSAPP_API_KEY: '',
    EMAIL_SMTP_HOST: '', EMAIL_SMTP_USER: '', EMAIL_SMTP_PASS: '', OUTBOUND_ALLOWLIST: '' });
  raw = (sql, p) => dbh.db.query(sql, p);
  const { createApp } = await import('../src/app.js');
  const { hashPassword } = await import('../src/auth.js');
  await raw(`insert into companies (id, name) values ('co_i', 'Interest Co')`);
  const hash = await hashPassword('Staff12345');
  const au = (await raw(`insert into users (email,password_hash,role) values ('admin.i@example.com',$1,'admin') returning id`, [hash])).rows[0].id;
  await raw(`insert into admins (id,user_id,name,email) values ('ad_i',$1,'Admin','admin.i@example.com')`, [au]);
  const ru = (await raw(`insert into users (email,password_hash,role) values ('rec.i@example.com',$1,'recruiter') returning id`, [hash])).rows[0].id;
  await raw(`insert into recruiters (id,name,email,company_id,user_id) values ('r_i','Rec I','rec.i@example.com','co_i',$1)`, [ru]);
  await raw(`insert into jobs (id,title,company_id,recruiter_id,location,mode,exp_label,status,skills,description,published_at)
             values ('j_i','Staff Nurse','co_i','r_i','Hyderabad','Onsite','1-5 yrs','open',$1,'Nursing.',now())`, [['ICU']]);
  await new Promise((r) => { server = createApp({ logger: { error() {}, log() {} } }).listen(API_PORT, '127.0.0.1', r); });
  admin = makeClient(`http://127.0.0.1:${API_PORT}`);
  await admin.get('/api/health');
  assert.equal((await admin.post('/api/auth/login', { email: 'admin.i@example.com', password: 'Staff12345' })).status, 200);
});

test('a wrong password saves nothing; a right one connects and syncs', async () => {
  const body = { recruiterId: 'r_i', address: BOX, host: '127.0.0.1', port: IMAP_PORT };
  const no = await admin.post('/api/intake/webmail-connections', { ...body, password: 'wrong' });
  assert.equal(no.status, 400, JSON.stringify(no.body));
  assert.equal((await raw(`select count(*)::int as n from email_mailboxes`)).rows[0].n, 0);
  const yes = await admin.post('/api/intake/webmail-connections', { ...body, password: PASS });
  assert.equal(yes.status, 201, JSON.stringify(yes.body));
  for (let t = 0; t < 200; t += 1) {
    const x = await admin.get('/api/intake/webmail-import');
    if (x.body.mailboxes[0].status !== 'processing') break;
    await new Promise((r) => setTimeout(r, 200));
  }
});

test('only interested candidates with a resume are imported', async () => {
  const rows = (await raw(`select subject, from_address, status, reason, raw from email_messages order by message_id`)).rows;
  const report = rows.map((r) => `${r.status} | ${r.from_address.split(' <')[0]} | ${r.subject} | ${r.reason}`).join('\n');
  const people = (await raw(`select name, lower(email) as email, owner_recruiter_id, resume_file, education, coalesce(array_length(skills,1),0) as skills, exp_years from candidates`)).rows;
  console.log(report); console.log(JSON.stringify(people));
  const emails = people.map((p) => p.email).sort();
  assert.deepEqual(emails, [...good.map((p) => p.mail), 'padma.priya@cand-interest.in'].sort(), report);
  for (const p of people.filter((x) => x.email !== 'padma.priya@cand-interest.in')) {
    assert.equal(p.owner_recruiter_id, 'r_i');
    assert.match(p.resume_file || '', /resume/i, `${p.name} has the resume`);
  }
  assert.equal((await raw(`select count(*)::int as n from applications where job_id = 'j_i'`)).rows[0].n, 5);
  for (const r of rows.filter((x) => x.status === 'ignored')) assert.equal(r.raw, null, `skipped content is not held: ${r.subject}`);
});

test('dashboard counts, and a second sync imports nothing again', async () => {
  const x = await admin.get('/api/intake/webmail-import');
  assert.deepEqual(x.body.stats, { checked: 15, interested: 8, imported: 4, skipped: 10, duplicates: 1, failed: 0 });
  assert.ok(!JSON.stringify(x.body).includes(PASS));
  const before = (await raw(`select count(*)::int as n from candidates`)).rows[0].n;
  assert.equal((await admin.post('/api/intake/sync', {})).status, 200);
  assert.equal((await raw(`select count(*)::int as n from candidates`)).rows[0].n, before);
});

test.after(async () => { server.close(); mailServer.close(); await dbh.stop?.(); });
