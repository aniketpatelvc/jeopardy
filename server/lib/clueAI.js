/*
 * AI clue writing in two passes, so the model never marks its own homework:
 *  1. Write: one Claude call writes the clues with their answers.
 *  2. Check: a separate call sees only the clues and solves them, first from memory, then with web search for the ones it
 *     is not certain of. Its answers are compared. A search costs a cent, far more than the tokens, so it comes last.
 * A clue that fails is rewritten and checked once more, then left as 'needs_review' for the host.
 *
 * `ask(params)` sends one Messages API request and resolves with the response. Tests pass a fake.
 */
const DEFAULT_MODEL = 'claude-sonnet-5-6';
// The check reads long web pages, which is most of the cost, so it runs on a model at a twentieth of the price
const DEFAULT_CHECK_MODEL = 'claude-haiku-5-5';
const CLUES_PER_CATEGORY = 5;
const MAX_SEARCHES = 3; // First check of a category, and never more than one per uncertain clue
const RECHECK_SEARCHES = 1; // For one clue: Final, a single replacement, or whatever was rewritten
const MAX_PAUSES = 4;

const object = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const list = items => ({ type: 'array', items });
const STRING = { type: 'string' };
const WRITE_SCHEMA = object({ clues: list(object({ clue: STRING, answer: STRING })) });
const SOLVE_SCHEMA = object({
  results: list(object({
    number: { type: 'integer' },
    answer: STRING,
    source_url: STRING,
    other_answers: list(STRING),
    could_change: { type: 'boolean' }
  }))
});
const RECALL_SCHEMA = object({
  results: list(object({
    number: { type: 'integer' },
    answer: STRING,
    other_answers: list(STRING),
    could_change: { type: 'boolean' },
    sure: { type: 'boolean' }
  }))
});
const COMPARE_SCHEMA = object({ results: list(object({ number: { type: 'integer' }, same: { type: 'boolean' } })) });

const plain = text => String(text ?? '').normalize('NFKD').replace(/\p{M}/gu, '').replace(/&/g, ' and ');
const words = text => plain(text).toLowerCase().replace(/['’]/g, '').match(/[\p{L}\p{N}]+/gu) ?? [];

/** The bare answer, for comparing: no "What is…?", leading article, accents, case or punctuation. */
function answerKey(answer) {
  return words(answer).join(' ')
    .replace(/^(what|who|where|when)( is| are| was| were|s) /, '')
    .replace(/^(the|an|a) (?=.)/, '');
}

/** Whether the clue text contains the answer: all of it, or one of its proper names ("Washington" for "George Washington"). */
function givesAwayAnswer(clue, answer) {
  const key = answerKey(answer);
  if (!key) return false;
  if (` ${words(clue).join(' ')} `.includes(` ${key} `)) return true;
  const names = text => plain(text).replace(/['’]s\b/g, '').match(/\p{Lu}[\p{L}\p{N}]{3,}/gu) ?? [];
  const inClue = new Set(names(clue).map(name => name.toLowerCase()));
  return names(answer).some(name => inClue.has(name.toLowerCase()) && key.split(' ').includes(name.toLowerCase()));
}

/** Roughly what a response cost in dollars, from its own usage counts and the public prices (December 2026). */
function costOf({ model, usage } = {}) {
  const input = usage?.input_tokens ?? 0;
  const [inPrice, outPrice] = !/haiku/.test(model) ? [2, 10] : input > 100000 ? [0.5, 2.5] : [0.1, 0.5]; // Per million tokens
  return (input * inPrice + (usage?.output_tokens ?? 0) * outPrice) / 1e6 + (usage?.server_tool_use?.web_search_requests ?? 0) * 0.01;
}

class ClueError extends Error {}

function readJson(response) {
  if (response.stop_reason === 'refusal') throw new ClueError('Claude declined to write about this. Try a different prompt.');
  if (response.stop_reason !== 'end_turn') throw new ClueError('Claude did not finish its answer. Try again.');
  // Server tools can leave text before the JSON, so the answer is always the last text block.
  const text = response.content.filter(block => block.type === 'text').pop()?.text;
  try {
    return JSON.parse(text);
  } catch {
    throw new ClueError('Claude sent an answer the app could not read. Try again.');
  }
}

const urlKey = url => String(url).trim().replace(/#.*$/, '').replace(/\/$/, '');

function foundUrls(content) {
  const urls = new Map();
  for (const block of content) {
    // A failed search has an error object here instead of a list
    if (block.type !== 'web_search_tool_result' || !Array.isArray(block.content)) continue;
    for (const result of block.content) {
      if (/^https?:\/\//i.test(result.url)) urls.set(urlKey(result.url), result.url);
    }
  }
  return urls;
}

/** Judged against people who know the category, because a "hard" clue on a niche subject is otherwise its best-known fact. */
const LEVELS = {
  Easy: 'most adults would get it, even if the subject is not their thing.',
  Medium: 'someone with a casual interest in the subject would get most of these.',
  Hard: 'a casual fan should miss most of these, and a keen fan should have to think. Skip the main characters, best-known titles and first facts anyone learns.',
  'Extra hard': 'a devoted fan or expert should miss about half of these. Use minor characters, lesser-known works, exact names, places and behind-the-scenes facts, and nothing from the opening of an encyclopedia article.'
};
const HARD = new Set(['Hard', 'Extra hard']);

function createClueWriter({ ask, model = DEFAULT_MODEL, checkModel = DEFAULT_CHECK_MODEL, today = () => new Date().toISOString().slice(0, 10) }) {
  const request = (useModel, effort, system, content, schema, extra = {}) => ({
    model: useModel,
    max_tokens: 8000,
    system,
    messages: [{ role: 'user', content }],
    output_config: { effort, format: { type: 'json_schema', schema } },
    ...extra
  });

  async function write(item, { count, keep = [], avoid = [], fix = [], slot }) {
    const personal = item.personal;
    const system = [
      'You write clues for a home game of Jeopardy!. Each clue is a short statement (at most 35 words) and the answer is the name or thing it describes, without "What is".',
      'Every clue must have exactly one correct answer, and must not contain the answer or a word that gives it away. Never repeat an answer or a fact.',
      personal
        ? 'This is a personal category. Use ONLY the facts the host typed. Never add, guess or embellish a detail, and never use outside knowledge about these people.'
        : 'Use well-documented facts you are certain of, that a web search can confirm. Avoid facts that change over time (records, office holders, populations, "current" or "latest" anything). If you must use one, put the date in the clue.',
      'Follow the host\'s category prompt.',
      ...(personal
        ? [`The difficulty is ${item.difficulty}: pick and word the host's facts to match.`]
        : [
            `The difficulty is ${item.difficulty}: ${LEVELS[item.difficulty] ?? LEVELS.Medium} It is the level of every clue, the first one included. Order the clues within it.`,
            ...(HARD.has(item.difficulty) ? ['Make a clue hard through what it asks, never through vague or tricky wording. Leave out the famous detail that would let someone guess, but keep enough for exactly one answer, on a fact that a web search can confirm.'] : [])
          ])
    ].join('\n');
    const order = item.final
      ? 'Write 1 Final Jeopardy clue: harder than a normal clue, but solvable by reasoning from its hints.'
      : slot
        ? `Write 1 clue for position ${slot} of ${CLUES_PER_CATEGORY}, where 1 is the easiest and ${CLUES_PER_CATEGORY} the hardest.`
        : fix.length
          ? `Write ${count} replacement clues, in the same order and at the same difficulty as the rejected ones. Use a different fact when a clue had several answers, no source or a wrong answer.`
          : `Write ${count} clues, ordered from easiest to hardest.`;
    const brief = {
      today: today(),
      category: item.name,
      category_prompt: item.prompt,
      difficulty: item.difficulty,
      ...(personal && { facts_from_host: item.facts }),
      answers_already_used: avoid,
      ...(keep.length && { other_clues_in_category: keep.map(({ clue, answer }) => ({ clue, answer })) }),
      ...(fix.length && { rejected: fix })
    };
    const { clues } = readJson(await ask(request(model, 'low', system, `${order}\n\n${JSON.stringify(brief, null, 1)}`, WRITE_SCHEMA)));
    const written = clues.slice(0, count).map(({ clue, answer }) => ({ clue: clue.trim(), answer: answer.trim() }));
    if (written.length < count || written.some(({ clue, answer }) => !clue || !answer)) {
      throw new ClueError('Claude did not write enough clues. Try again.');
    }
    return written;
  }

  /** Solve clues without the intended answers. The request is built from clue text alone. No searches means from memory. */
  async function solve(item, clues, searches) {
    const personal = item.personal;
    const system = [
      'You are fact-checking a trivia game. Solve each clue on its own. You are not given the intended answers.',
      personal
        ? 'Use ONLY the facts below. If they do not settle a clue, leave its answer empty. Set source_url to an empty string.'
        : !searches ? 'Answer from memory. sure: true only if you are certain of the answer and certain that every detail in the clue is correct. When in any doubt, it is false.'
        : `Search the web to confirm your answers. You have at most ${searches} searches for all the clues, so make each one count. Set source_url to the page from your search results that best supports the answer, copied exactly, or an empty string if none does. Never use a URL that was not in your results.`,
      'other_answers: different answers that fit the clue just as well. Do not list other names or spellings of the same answer. Leave it empty when only one answer fits.',
      'could_change: true if the correct answer could become different in the future and the clue gives no date.',
      'If you cannot solve a clue, leave its answer empty. Return one result per clue number.'
    ].join('\n');
    const content = JSON.stringify({
      today: today(),
      category: item.name,
      ...(personal && { facts: item.facts }),
      clues: clues.map((clue, i) => ({ number: i + 1, clue }))
    }, null, 1);
    const params = request(checkModel, 'medium', system, content, personal || searches ? SOLVE_SCHEMA : RECALL_SCHEMA, personal || !searches ? {} : {
      tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: searches }]
    });
    const urls = new Map();
    for (let pauses = 0; ; pauses++) {
      const response = await ask(params);
      foundUrls(response.content).forEach((url, key) => urls.set(key, url));
      if (response.stop_reason !== 'pause_turn' || pauses >= MAX_PAUSES) {
        const { results } = readJson(response);
        return clues.map((_, i) => {
          const result = results.find(r => r.number === i + 1);
          return result && { ...result, source: urls.get(urlKey(result.source_url)) ?? null };
        });
      }
      // A long search turn pauses; sending it back unchanged resumes it under the same search limit.
      params.messages = [...params.messages, { role: 'assistant', content: response.content }];
    }
  }

  /** Which pairs mean the same thing. Different wording goes to a small call without tools. */
  async function compare(pairs) {
    const same = pairs.map(({ intended, solved }) => answerKey(intended) === answerKey(solved));
    const unsure = pairs.map((pair, i) => ({ ...pair, i })).filter(({ i, solved }) => !same[i] && answerKey(solved));
    if (unsure.length) {
      const system = 'You judge a trivia game. For each clue, decide whether the two answers name the same thing, so that a fair host would accept either. A surname for a full name is the same. A different, broader or narrower thing is not.';
      const content = JSON.stringify(unsure.map(({ clue, intended, solved }, n) => ({ number: n + 1, clue, answer_a: intended, answer_b: solved })), null, 1);
      const { results } = readJson(await ask(request(checkModel, 'low', system, content, COMPARE_SCHEMA)));
      unsure.forEach(({ i }, n) => { same[i] = results.find(r => r.number === n + 1)?.same === true; });
    }
    return same;
  }

  /** One finding per clue: { problem: string | null, source: string | null }. */
  async function check(item, clues, searches) {
    const findings = Array(clues.length).fill(null);
    if (!item.personal) {
      const recalled = await solve(item, clues.map(c => c.clue), 0);
      const certain = clues.map((c, i) => ({ ...c, i, result: recalled[i] }))
        .filter(({ result: r }) => r?.sure && answerKey(r.answer) && !r.other_answers.length && !r.could_change);
      const agreed = await compare(certain.map(c => ({ clue: c.clue, intended: c.answer, solved: c.result.answer })));
      certain.forEach(({ i }, n) => { if (agreed[n]) findings[i] = { problem: null, source: null }; });
    }
    const open = clues.filter((_, i) => !findings[i]);
    const looked = open.length ? await lookUp(item, open, Math.min(searches, open.length)) : [];
    return findings.map(finding => finding ?? looked.shift());
  }

  async function lookUp(item, clues, searches) {
    const solved = await solve(item, clues.map(c => c.clue), searches);
    const same = await compare(clues.map((c, i) => ({ clue: c.clue, intended: c.answer, solved: solved[i]?.answer ?? '' })));
    return clues.map((_, i) => {
      const result = solved[i];
      const source = result?.source ?? null;
      const problem = !answerKey(result?.answer)
        ? item.personal ? 'Your facts do not clearly support this answer.' : 'The checker could not solve this clue.'
        : !same[i] ? `The checker got a different answer: ${result.answer}.`
          : result.other_answers.length ? `Other answers may fit: ${result.other_answers.join(', ')}.`
            : result.could_change ? 'The answer could change over time, and the clue has no date.'
              : !item.personal && !source ? 'No good source was found.'
                : null;
      return { problem, source };
    });
  }

  /**
   * Generate one item: a category (5 clues), Final (1 clue), or a single replacement clue when item.slot is set.
   * `used` is a Map of answer key -> answer for the whole board. It is shared by items running side by side, and
   * claims are made in the same tick as the check, so two categories cannot both keep one answer.
   */
  async function generate(item, used = new Map(), onStep = () => {}) {
    const count = item.final || item.slot ? 1 : CLUES_PER_CATEGORY;
    const keep = item.slot ? item.keep : [];
    const clues = Array(count).fill(null);

    const place = (index, { clue, answer }) => {
      const key = answerKey(answer);
      const problem = givesAwayAnswer(clue, answer) ? 'The clue gives away its answer.'
        : used.has(key) ? 'This answer is already on the board or in a past game.'
          : null;
      if (!problem) used.set(key, answer);
      clues[index] = { clue, answer, source: null, problem, checked: false, claimed: problem ? null : key };
    };
    const review = async (indexes, searches) => {
      if (!indexes.length) return;
      const findings = await check(item, indexes.map(i => clues[i]), searches);
      indexes.forEach((i, n) => Object.assign(clues[i], findings[n], { checked: true }));
    };
    const sound = indexes => indexes.filter(i => !clues[i].problem);
    const all = clues.map((_, i) => i);

    onStep('writing');
    (await write(item, { count, keep, avoid: [...used.values()], slot: item.slot })).forEach((c, i) => place(i, c));

    // From here on there are clues worth keeping, so a failed call leaves them for the host to review.
    try {
      onStep('checking');
      await review(sound(all), count === 1 ? RECHECK_SEARCHES : MAX_SEARCHES);
      const failed = all.filter(i => clues[i].problem);
      if (failed.length) {
        onStep('rewriting');
        const rewritten = await write(item, {
          count: failed.length,
          slot: item.slot,
          keep: [...keep, ...sound(all).map(i => clues[i])],
          avoid: [...used.values()],
          fix: failed.map(i => ({ position: i + 1, clue: clues[i].clue, answer: clues[i].answer, problem: clues[i].problem }))
        });
        failed.forEach((i, n) => {
          if (clues[i].claimed) used.delete(clues[i].claimed);
          place(i, rewritten[n]);
        });
        onStep('checking');
        await review(sound(failed), RECHECK_SEARCHES);
      }
    } catch (error) {
      sound(all).filter(i => !clues[i].checked).forEach(i => { clues[i].problem = 'The check did not finish.'; });
      onStep('unchecked', error);
    }

    return clues.map(({ clue, answer, source, problem }) => ({
      clue,
      answer,
      source,
      status: problem ? 'needs_review' : item.personal ? 'from_host' : 'verified',
      reason: problem
    }));
  }

  return { generate };
}

module.exports = { DIFFICULTIES: Object.keys(LEVELS), createClueWriter, ClueError, answerKey, givesAwayAnswer, costOf, DEFAULT_MODEL, DEFAULT_CHECK_MODEL, CLUES_PER_CATEGORY, MAX_SEARCHES, RECHECK_SEARCHES };
