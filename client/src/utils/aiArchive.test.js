import assert from 'node:assert/strict';
import test from 'node:test';
import { applyJob, jobRequest, newDraft, parseDraft, patchClue, patchRow } from './aiGame.ts';
import { fits, markPlayed, mergeArchive, parseArchive, pastAnswers, syncArchive, toRow } from './aiArchive.ts';

const clues = (prefix, n = 5) => Array.from({ length: n }, (_, i) => ({ clue: `${prefix} clue ${i}`, answer: `${prefix}${i}`, source: null, status: 'verified', reason: null }));
const write = (draft, id, row, prefix, n) =>
  applyJob({ ...draft, job: { id, targets: [{ row }] } }, id, [{ id: row, status: 'done', clues: clues(prefix, n) }]);

test('each written category is archived once, edits update it, and rewriting keeps the old one', () => {
  let draft = write(patchRow(newDraft(), 'c1', { name: 'Rivers' }), 'job1', 'c1', 'A');
  let archive = syncArchive([], draft, 1);
  assert.deepEqual(archive.map(c => [c.name, c.savedAt]), [['Rivers', 1]]);
  assert.equal(syncArchive(archive, draft, 2), archive, 'nothing changed');
  draft = patchClue(draft, 'c1', 0, { clue: 'Edited' });
  archive = syncArchive(archive, draft, 3);
  assert.deepEqual([archive.length, archive[0].clues[0].clue, archive[0].savedAt], [1, 'Edited', 1]);
  // One replaced clue is an edit; a whole new set is a new category
  draft = applyJob({ ...draft, job: { id: 'job2', targets: [{ row: 'c1', slot: 2 }] } }, 'job2', [{ id: 'c1', status: 'done', clues: clues('S', 1) }]);
  archive = syncArchive(archive, draft, 4);
  assert.deepEqual([archive.length, archive[0].clues[1].answer], [1, 'S0']);
  archive = syncArchive(archive, write(draft, 'job3', 'c1', 'B'), 5);
  assert.deepEqual(archive.map(c => c.clues[0].answer), ['B0', 'A0']);
});

test('a past category can be put in any row of its kind', () => {
  const archive = syncArchive([], write(write(newDraft(), 'j1', 'c1', 'A'), 'j2', 'final', 'F', 1), 1);
  const five = archive.find(c => c.clues.length === 5);
  assert.deepEqual([fits(five, 'c9'), fits(five, 'final')], [true, false]);
  const reused = patchRow(newDraft(), 'c4', toRow(five));
  assert.deepEqual(reused.rows[3].clues, five.clues);
  assert.equal(syncArchive(archive, reused, 9), archive, 'reusing does not make a second copy');
  assert.deepEqual(markPlayed(archive, [five.id, undefined], 7).map(c => c.playedAt).sort(), [7, undefined]);
});

test('new clues stay clear of past answers, except family ones', () => {
  let draft = patchRow(newDraft(), 'c1', { personal: true, facts: 'x' });
  draft = write(write(draft, 'j1', 'c1', 'Family'), 'j2', 'c2', 'World');
  const past = pastAnswers(syncArchive([], draft, 1));
  assert.deepEqual(past, ['World0', 'World1', 'World2', 'World3', 'World4']);
  assert.deepEqual(jobRequest(patchRow(newDraft(), 'c1', { name: 'New' }), [{ row: 'c1' }], past).used, past);
  assert.equal(jobRequest(draft, [{ row: 'c3' }], past).used.length, 10, 'no answer is sent twice');
});

test('a backup merges in, and broken or unsafe entries are dropped', () => {
  const archive = syncArchive([], write(newDraft(), 'j1', 'c1', 'A'), 1);
  const other = syncArchive([], write(newDraft(), 'j2', 'c1', 'B'), 2);
  const backup = parseArchive(JSON.stringify([...other, { ...archive[0], name: 'Older copy' }]));
  assert.deepEqual(mergeArchive(archive, backup).map(c => [c.id, c.name]), [['j2:c1', ''], ['j1:c1', '']]);
  const unsafe = { ...archive[0], clues: archive[0].clues.map(c => ({ ...c, source: 'javascript:alert(1)' })) };
  for (const bad of [null, '{', '{}', '[null,{"id":"x"}]', JSON.stringify([unsafe])]) assert.deepEqual(parseArchive(bad), []);
});

test('a draft from before the archive is archived too', () => {
  const old = write(newDraft(), 'j1', 'c1', 'A');
  delete old.rows[0].entry;
  assert.equal(syncArchive([], parseDraft(JSON.stringify(old)), 1).length, 1);
});
