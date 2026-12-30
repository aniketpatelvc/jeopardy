import assert from 'node:assert/strict';
import test from 'node:test';
import { activeRows, applyJob, buildGame, dropJob, jobRequest, newDraft, openWork, parseDraft, patchClue, patchRow } from './aiGame.ts';
import { fillBlanks, IDEAS } from './ideas.ts';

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

test('approved clues become the rounds a room loads', () => {
  const doubles = round => round.map(c => c.clues.filter(k => k.isDailyDouble).length).sort().join('');
  for (const size of [6, 12]) {
    const { id, title, rounds } = buildGame(filledDraft(size), Math.random, 5);
    assert.deepEqual([id, title], ['custom_5', 'Test night']);
    assert.equal(rounds.JEOPARDY.length, 6);
    assert.equal(doubles(rounds.JEOPARDY), '000001');
    assert.deepEqual(rounds.JEOPARDY[1].clues.map(c => c.value), [200, 400, 600, 800, 1000]);
    assert.equal(rounds.JEOPARDY[1].clues[2].question, 'c2-3');
    assert.equal(rounds.DOUBLE_JEOPARDY.length, size - 6);
    if (size === 12) {
      assert.equal(doubles(rounds.DOUBLE_JEOPARDY), '000011');
      assert.equal(rounds.DOUBLE_JEOPARDY[0].title, 'Name c7');
      assert.equal(rounds.DOUBLE_JEOPARDY[0].clues[4].value, 2000);
    }
    const [final] = rounds.FINAL_JEOPARDY;
    assert.deepEqual([final.title, final.clues.length, final.clues[0].answer], ['Name final', 1, 'final-1 answer']);
    const all = Object.values(rounds).flat();
    assert.equal(new Set(all.flatMap(c => [c.id, ...c.clues.map(k => k.id)])).size, size * 6 + 2);
    assert.ok(all.flatMap(c => c.clues).filter(c => c.isDailyDouble).every(c => c.value >= 600));
  }
});

test('blank categories are named for the host, without repeats', () => {
  let draft = patchRow(newDraft(), 'c1', { name: 'world capitals' });
  draft = patchRow(draft, 'c2', { personal: true });
  const used = IDEAS.slice(0, 50);
  const names = activeRows(fillBlanks(draft, used)).map(r => r.name);
  assert.deepEqual(names.slice(0, 2), ['world capitals', '']);
  assert.equal(new Set(names).size, 7);
  assert.ok(names.slice(2).every(n => IDEAS.includes(n) && !used.includes(n)));
  // Once every idea has been used they come round again
  assert.ok(activeRows(fillBlanks({ ...newDraft(), categories: 12 }, IDEAS)).every(r => r.name));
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
