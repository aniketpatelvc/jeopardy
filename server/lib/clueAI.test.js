const assert = require('node:assert/strict');
const test = require('node:test');
const { DIFFICULTIES, createClueWriter, answerKey, givesAwayAnswer, costOf, MAX_SEARCHES, RECHECK_SEARCHES } = require('./clueAI');
const { fakeClaude, reply } = require('./fakeClaude');

const category = { id: 'c1', name: 'Rivers', prompt: 'easy', difficulty: 'Hard', personal: false, final: false };
const five = ['Nile', 'Amazon', 'Danube', 'Ganges', 'Volga'].map((answer, i) => ({ clue: `River fact ${i + 1}`, answer }));

test('five clues are written, solved without their answers, and verified with a real source', async () => {
  const claude = fakeClaude({ write: [five] });
  const clues = await createClueWriter({ ask: claude.ask }).generate(category);

  assert.deepEqual(clues.map(c => c.status), Array(5).fill('verified'));
  assert.deepEqual(clues.map(c => c.answer), five.map(c => c.answer));
  assert.equal(clues[0].source, 'https://example.org/nile');
  assert.equal(claude.calls.length, 3);

  const [write, recall, solve] = claude.calls;
  assert.equal(write.model, 'claude-sonnet-5-6');
  assert.match(JSON.stringify(write.messages), /difficulty[^,]*Hard/);
  assert.equal(solve.model, 'claude-haiku-5-5');
  assert.equal(write.tools, undefined);
  // The checker sees every clue and none of the intended answers
  const seen = JSON.stringify([recall, solve]);
  assert.equal(recall.tools, undefined);
  five.forEach(({ clue, answer }) => {
    assert.ok(seen.includes(clue));
    assert.ok(!seen.includes(answer), `${answer} leaked to the checker`);
  });
  assert.equal(solve.tools[0].max_uses, MAX_SEARCHES);
});

test('a different answer, no source, several answers or a changing fact is rewritten once, then left for review', async t => {
  const cases = {
    'different answer': { answer: 'Rhine' },
    'no source': { source_url: '' },
    'made-up source': { source_url: 'https://made-up.example/page' },
    'several answers': { other_answers: ['Congo'] },
    'changing fact': { could_change: true },
    unsolved: { answer: '' }
  };
  for (const [name, bad] of Object.entries(cases)) {
    await t.test(name, async () => {
      // The first clue fails; its replacement passes
      const fixed = fakeClaude({ write: [five, [{ clue: 'A better fact', answer: 'Mekong' }]], solve: { 'River fact 1': bad } });
      const good = await createClueWriter({ ask: fixed.ask }).generate(category);
      assert.equal(good[0].answer, 'Mekong');
      assert.deepEqual(good.map(c => c.status), Array(5).fill('verified'));
      const recheck = fixed.solves()[1];
      assert.equal(recheck.tools[0].max_uses, RECHECK_SEARCHES);
      assert.ok(!recheck.messages[0].content.includes('River fact 2'), 'clues that passed are not checked again');

      // The replacement fails too: no third attempt
      const broken = fakeClaude({ write: [five, [{ clue: 'Still bad', answer: 'Mekong' }]], solve: { 'River fact 1': bad, 'Still bad': bad } });
      const left = await createClueWriter({ ask: broken.ask }).generate(category);
      assert.equal(left[0].status, 'needs_review');
      assert.ok(left[0].reason);
      assert.deepEqual(left.slice(1).map(c => c.status), Array(4).fill('verified'));
      assert.equal(broken.writes().length, 2);
      assert.equal(broken.solves().length, 2);
    });
  }
});

test('answers in different words count as the same only when the judge says so', async () => {
  const run = async same => {
    const claude = fakeClaude({ write: [five, [five[0]]], solve: { 'River fact 1': { answer: 'River Nile' } }, same: () => same });
    return (await createClueWriter({ ask: claude.ask }).generate(category))[0].status;
  };
  assert.equal(await run(true), 'verified');
  assert.equal(await run(false), 'needs_review');
});

test('a clue that contains its answer, or repeats one on the board, is never accepted', async () => {
  const written = [{ clue: 'The Nile is this river', answer: 'the Nile' }, { clue: 'Longest in Europe', answer: 'The Volga' }, ...five.slice(2, 4), { clue: 'Again', answer: 'danube' }];
  const claude = fakeClaude({ write: [written, written.slice(0, 2).concat(written[4])] });
  const clues = await createClueWriter({ ask: claude.ask }).generate(category, new Map([['volga', 'Volga']]));
  assert.deepEqual(clues.map(c => c.status), ['needs_review', 'needs_review', 'verified', 'verified', 'needs_review']);
  assert.match(clues[0].reason, /gives away/);
  assert.match(clues[1].reason, /already on the board/);
  assert.match(clues[4].reason, /already on the board/);
  assert.equal(claude.solves().length, 1, 'clues already rejected use no searches');
});

test('two categories written side by side cannot keep the same answer', async () => {
  const used = new Map();
  const run = replacement => {
    const claude = fakeClaude({ write: [five, five.map((c, i) => ({ clue: `New ${i}`, answer: `${replacement} ${i}` }))] });
    return createClueWriter({ ask: claude.ask }).generate(category, used);
  };
  const boards = await Promise.all([run('Alpha'), run('Beta')]);
  const answers = boards.flat().map(c => answerKey(c.answer));
  assert.equal(new Set(answers).size, 10);
});

test('a personal category uses only the host\'s facts and never searches', async () => {
  const item = { ...category, personal: true, facts: 'Grandma grew up in Pune.' };
  const claude = fakeClaude({ write: [five, [{ clue: 'Unsupported', answer: 'Goa' }]], solve: { 'River fact 5': { answer: '' }, Unsupported: { answer: '' } } });
  const clues = await createClueWriter({ ask: claude.ask }).generate(item);
  assert.deepEqual(clues.map(c => c.status), ['from_host', 'from_host', 'from_host', 'from_host', 'needs_review']);
  assert.ok(clues.every(c => c.source === null));
  assert.ok(claude.calls.every(call => !call.tools));
  assert.ok(claude.calls[0].messages[0].content.includes('Grandma grew up in Pune.'));
});

test('when the check breaks, the written clues are kept for review', async () => {
  const claude = fakeClaude({ write: [five], solveError: new Error('down') });
  const steps = [];
  const clues = await createClueWriter({ ask: claude.ask }).generate(category, new Map(), step => steps.push(step));
  assert.deepEqual(clues.map(c => c.status), Array(5).fill('needs_review'));
  assert.equal(clues[0].clue, 'River fact 1');
  assert.deepEqual(steps, ['writing', 'checking', 'unchecked']);
});

test('when only the rewrite breaks, clues that passed stay verified', async () => {
  const claude = fakeClaude({ write: [five], solve: { 'River fact 1': { answer: 'Rhine' } } });
  const clues = await createClueWriter({ ask: claude.ask }).generate(category);
  assert.deepEqual(clues.map(c => c.status), ['needs_review', ...Array(4).fill('verified')]);
  assert.match(clues[0].reason, /Rhine/);
});

test('Final is one clue, and a single clue is replaced at its own difficulty', async () => {
  const final = fakeClaude({ write: [[{ clue: 'Hard one', answer: 'Lena' }]] });
  assert.equal((await createClueWriter({ ask: final.ask }).generate({ ...category, final: true })).length, 1);
  assert.match(final.calls[0].messages[0].content, /Final Jeopardy/);

  const slot = fakeClaude({ write: [[{ clue: 'Fresh', answer: 'Lena' }]] });
  const clues = await createClueWriter({ ask: slot.ask }).generate({ ...category, slot: 4, keep: five.slice(0, 4) });
  assert.equal(clues.length, 1);
  assert.match(slot.calls[0].messages[0].content, /position 4 of 5/);
  assert.equal(slot.solves()[0].tools[0].max_uses, RECHECK_SEARCHES);
});

test('a paused search turn is resumed with its content unchanged', async () => {
  const paused = { stop_reason: 'pause_turn', content: [{ type: 'web_search_tool_result', content: [{ type: 'web_search_result', url: 'https://example.org/nile', encrypted_content: 'x' }] }] };
  const claude = fakeClaude({ write: [five] });
  let first = true;
  const ask = async params => {
    if (params.tools && first) { first = false; claude.calls.push(params); return paused; }
    return claude.ask(params);
  };
  const clues = await createClueWriter({ ask }).generate(category);
  assert.equal(clues[0].status, 'verified');
  const resumed = claude.calls.at(-1);
  assert.deepEqual(resumed.messages[1], { role: 'assistant', content: paused.content });
});

test('a refusal, a cut-off answer or too few clues fails the category', async () => {
  const generate = response => createClueWriter({ ask: async () => response }).generate(category);
  await assert.rejects(generate({ stop_reason: 'refusal', content: [] }), /declined/);
  await assert.rejects(generate({ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"clues":[' }] }), /did not finish/);
  await assert.rejects(generate({ stop_reason: 'schema_enforcement_failed', content: [] }), /did not finish/);
  await assert.rejects(generate(reply({ clues: five.slice(0, 3) })), /enough clues/);
});

test('answers are compared by their substance', () => {
  for (const same of ['Hank Aaron', 'Who is Hank Aaron?', 'hank  aaron']) assert.equal(answerKey(same), 'hank aaron');
  assert.equal(answerKey('What is the Beyoncé?'), 'beyonce');
  assert.equal(answerKey('Dungeons & Dragons'), answerKey('Dungeons and Dragons'));
  assert.equal(givesAwayAnswer('Washington state is named for him', 'George Washington'), true);
  assert.equal(givesAwayAnswer("Washington's face is on the dollar", 'George Washington'), true);
  assert.equal(givesAwayAnswer('This river runs through Brazil', 'Amazon River'), false);
  assert.equal(givesAwayAnswer('This planet has rings', 'Saturn'), false);
});

test('cost adds up tokens and searches at each model\'s price', () => {
  const usage = { input_tokens: 50000, output_tokens: 2000, server_tool_use: { web_search_requests: 5 } };
  assert.equal(costOf({ model: 'claude-haiku-5-5', usage }).toFixed(4), '0.0560');
  assert.equal(costOf({ model: 'claude-sonnet-5-6', usage: { input_tokens: 1000, output_tokens: 2000 } }).toFixed(4), '0.0220');
  assert.equal(costOf({}), 0);
});

test('each difficulty gives the writer its own bar', async () => {
  const system = async (difficulty, extra) => {
    const claude = fakeClaude({ write: [five] });
    await createClueWriter({ ask: claude.ask }).generate({ ...category, difficulty, ...extra });
    return JSON.stringify(claude.calls[0].system);
  };
  const briefs = await Promise.all(DIFFICULTIES.map(d => system(d)));
  assert.equal(new Set(briefs).size, 4);
  assert.match(briefs[3], /The difficulty is Extra hard: a devoted fan/);
  assert.deepEqual(briefs.map(b => /famous detail/.test(b)), [false, false, true, true]);
  assert.doesNotMatch(await system('Extra hard', { personal: true, facts: 'Biscuit was our dog.' }), /web search|minor characters/, 'family facts stay the only source');
});

test('clues solved from memory with certainty are not searched for, and the rest get one search each at most', async () => {
  const run = async (sure, solve) => {
    const claude = fakeClaude({ write: [five, five], sure, solve });
    return { claude, clues: await createClueWriter({ ask: claude.ask }).generate(category) };
  };
  const easy = await run(() => true);
  assert.equal(easy.claude.solves().length, 0);
  assert.ok(easy.clues.every(c => c.status === 'verified' && c.source === null));

  const mixed = await run(clue => clue !== 'River fact 2' && clue !== 'River fact 4');
  const [search] = mixed.claude.solves();
  assert.equal(search.tools[0].max_uses, 2);
  assert.deepEqual(JSON.parse(search.messages[0].content).clues.map(c => c.clue), ['River fact 2', 'River fact 4']);
  assert.deepEqual(mixed.clues.map(c => c.source), [null, 'https://example.org/amazon', null, 'https://example.org/ganges', null]);
  assert.deepEqual(mixed.clues.map(c => c.answer), five.map(c => c.answer));

  // Certain but different, ambiguous or changeable still goes to the web
  for (const doubt of [{ answer: 'Rhine' }, { other_answers: ['Congo'] }, { could_change: true }]) {
    assert.ok((await run(() => true, { 'River fact 1': doubt })).claude.solves().length >= 1);
  }
});
