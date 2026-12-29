// ai_interview_part_reheard (0186): the server's hearing replaces the browser's caption, and only that
import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestDb } from './harness.mjs';

test('a re-heard answer replaces the caption; translated, much shorter and graded ones stay', async () => {
  const dbh = await startTestDb(5641);
  const q = async (s, p) => (await dbh.db.query(s, p)).rows;
  try {
    // only the columns the function reads are filled: foreign keys are switched off for these rows
    await q(`set session_replication_role = replica`);
    await q(`insert into ai_interviews (id, candidate_id, job_id, application_id, status) values ('iv1','c1','j1','a1','in_progress')`);
    await q(`insert into ai_interview_answers (ai_interview_id, seq, question, category) values ('iv1',1,'Q1','technical')`);
    const save = (text) => q(`insert into ai_interview_answer_parts (interview_id, seq, part, question, answered, transcript, submitted_at, transcript_confidence)
      values ('iv1',1,'main','Q1',false,$1,now(),0.3) on conflict (interview_id, seq, part) do update set transcript = excluded.transcript`, [text]);
    const hear = async (text) => (await q(`select ai_interview_part_reheard('iv1','c1',1,'main',$1) as r`, [text]))[0].r;

    assert.equal(await hear('I have eight years of experience'), 'not-saved');
    await save('string put application I');
    assert.equal(await hear('I have eight years of experience in Java'), 'replaced');
    const [a] = await q(`select answered, answer_summary, transcription_confidence from ai_interview_answers where ai_interview_id='iv1'`);
    assert.deepEqual(a, { answered: true, answer_summary: 'I have eight years of experience in Java', transcription_confidence: null });
    assert.equal(await hear('just four words here'), 'kept');
    await save('my answer (Spoken in Telugu; translated to English by machine.)');
    assert.equal(await hear('something completely different said here now in English words'), 'kept');
    await save('');
    assert.equal(await hear('heard although the caption was empty'), 'replaced');
    await q(`update ai_interviews set status='completed' where id='iv1'`);
    assert.equal(await hear('too late to change anything at all now'), 'closed');
    assert.equal((await q(`select ai_interview_part_reheard('iv1','someone-else',1,'main','x y z w') as r`))[0].r, 'closed');
  } finally {
    await dbh.stop();
  }
});
