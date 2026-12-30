import assert from 'node:assert/strict';
import test from 'node:test';
import { activeRows, applyJob, buildGame, dropJob, hasDoubleJeopardy, jobRequest, newDraft, openWork, parseDraft, patchClue, patchRow } from './aiGame.ts';
import { convertLegacyGame } from './legacyGameConverter.ts';

const clue = (text, status = 'verified') => ({ clue: text, answer: `${text} answer`, source: null, status, reason: null });

function filledDraft(categories) {
  const draft = { ...newDraft(), title: 'Test night', categories };
  return { ...draft, rows: draft.rows.map(row => ({
    ...row,
    name: `Name ${row.id}`,
    entry: `job:${row.id}`,
    clues: Array.from({ length: row.id === 'final' ? 1 : 5 }, (_, i) => clue(`${row.id}-${i + 1}`))
  })) };
}

test('a game cannot be used while a clue is missing or needs review', () => {
  const draft = filledDraft(6);
  assert.equal(openWork(draft).ready, true);
  const review = patchClue(draft, 'c3', 1, { status: 'needs_review' });
  assert.deepEqual(openWork(review), { missing: 0, review: 1, ready: false });
  assert.throws(() => buildGame(review), /review/);
  assert.equal(openWork(patchClue(review, 'c3', 1, { status: 'approved' })).ready, true);
  assert.equal(openWork(patchRow(draft, 'final', { clues: [] })).ready, false);
  // Rows 7 to 12 do not matter to a 6-category game
  const six = patchClue(draft, 'c9', 0, { status: 'needs_review' });
  assert.equal(openWork(six).ready, true);
  assert.equal(openWork({ ...six, categories: 12 }).ready, false);
});

test('approved clues become a game the app loads, with Final Jeopardy', () => {
  for (const [size, rounds] of [[6, { j: 6, dj: 0, fj: 1 }], [12, { j: 6, dj: 6, fj: 1 }]]) {
    const game = buildGame(filledDraft(size), Math.random, 5);
    assert.equal(game.id, 'custom_5');
    assert.equal(hasDoubleJeopardy(game), size === 12);
    const loaded = convertLegacyGame(game);
    for (const [prefix, count] of Object.entries(rounds)) assert.equal(loaded.filter(c => c.id.startsWith(`${prefix}-`)).length, count);
    const final = loaded.at(-1);
    assert.equal(final.title, 'Name final');
    assert.equal(final.clues[0].question, 'final-1');
    assert.equal(final.clues[0].answer, 'final-1 answer');
    assert.equal(loaded[1].clues[2].question, 'c2-3');
    const doubles = prefix => loaded.filter(c => c.id.startsWith(prefix)).map(c => c.clues.filter(k => k.isDailyDouble).length);
    assert.equal(doubles('j-').reduce((a, b) => a + b, 0), 1);
    if (size === 12) assert.deepEqual(doubles('dj-').sort(), [0, 0, 0, 0, 1, 1]);
  }
});

test('Final loads from both the editor and the J! Archive format', () => {
  const load = game => convertLegacyGame({ id: 'x', game_title: 'x', category_FJ_1: { category_name: 'F' }, ...game })[0].clues[0].question;
  const written = clue_text => ({ clue_text, correct_response: 'a' });
  assert.equal(load({ clue_FJ_1_1: written('Editor') }), 'Editor');
  assert.equal(load({ clue_FJ: written('Archive') }), 'Archive');
  assert.equal(load({ clue_FJ: written('Archive'), clue_FJ_1_1: written('') }), 'Archive');
  assert.equal(load({}), '[Missing clue]');
});

test('finished rows arrive once, and a failure keeps what was there', () => {
  const base = { ...filledDraft(6), job: { id: 'j', targets: [{ row: 'c1' }, { row: 'c2', slot: 3 }, { row: 'c4' }] } };
  const items = [
    { id: 'c1', status: 'done', cost: 0.06, clues: [1, 2, 3, 4, 5].map(n => clue(`new-${n}`)) },
    { id: 'c2', status: 'failed', error: 'Try again.' },
    { id: 'c4', status: 'working' }
  ];
  let draft = applyJob(base, 'j', items);
  assert.equal(draft.rows[0].clues[0].clue, 'new-1');
  assert.equal(draft.rows[1].clues[2].clue, 'c2-3');
  assert.equal(draft.rows[1].error, 'Try again.');
  assert.deepEqual(draft.job.targets, [{ row: 'c4' }]);
  // An edit made while others are still running survives the next poll
  draft = applyJob(patchClue(draft, 'c1', 0, { clue: 'Mine' }), 'j', items);
  assert.equal(draft.rows[0].clues[0].clue, 'Mine');
  assert.equal(draft.cost, 0.06, 'each row is only charged once');
  const lost = dropJob(draft, 'Lost');
  assert.equal(lost.job, null);
  assert.equal(lost.rows[3].error, 'Lost');
  assert.equal(lost.rows[3].clues.length, 5);
  // One clue replaced in place
  const one = applyJob({ ...base, job: { id: 'k', targets: [{ row: 'c2', slot: 3 }] } }, 'k', [{ id: 'c2', status: 'done', clues: [clue('swap')] }]);
  assert.deepEqual(one.rows[1].clues.map(c => c.clue), ['c2-1', 'c2-2', 'swap', 'c2-4', 'c2-5']);
  assert.equal(one.job, null);
});

test('a request carries the answers to avoid, and facts only for personal rows', () => {
  let draft = patchRow(filledDraft(6), 'c1', { facts: 'Private' });
  let request = jobRequest(draft, [{ row: 'c1' }]);
  assert.equal(request.used.length, 31);
  assert.equal(request.items[0].facts, '');
  draft = patchRow(draft, 'c1', { personal: true });
  request = jobRequest(draft, [{ row: 'c1' }]);
  assert.equal(request.items[0].facts, 'Private');
  assert.equal(request.used.length, 26);
  const [slot] = jobRequest(draft, [{ row: 'c2', slot: 2 }]).items;
  assert.deepEqual([slot.slot, slot.keep.length], [2, 4]);
  assert.equal(jobRequest(draft, [{ row: 'final' }]).items[0].final, true);
});

test('a draft survives a reload, and a broken one starts fresh', () => {
  const draft = filledDraft(12);
  assert.deepEqual(parseDraft(JSON.stringify(draft)), draft);
  for (const bad of [null, '', '{', '{"version":0}']) assert.equal(activeRows(parseDraft(bad)).length, 7);
});
