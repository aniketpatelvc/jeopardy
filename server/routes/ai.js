/*
 * AI clue generation. A POST starts a job and answers at once; the page polls the job, so a locked phone or a dropped
 * connection does not lose paid work. Jobs live in memory: a restart drops them, and the page then offers to retry.
 */
const { randomUUID } = require('node:crypto');
const express = require('express');
const Anthropic = require('@anthropic-ai/sdk');
const { DIFFICULTIES, createClueWriter, ClueError, answerKey, costOf, DEFAULT_MODEL, DEFAULT_CHECK_MODEL, CLUES_PER_CATEGORY } = require('../lib/clueAI');
const { requireHost } = require('../lib/hostAuth');

const MAX_ITEMS = 13; // 12 categories and Final
const MAX_ACTIVE = 3; // Items generating at once, across all jobs
const KEEP_MS = 60 * 60 * 1000;
const DEFAULT_LIMIT = 40;

/** What went wrong, in words for the host. Never includes request details. */
function explain(error) {
  if (error instanceof ClueError) return error.message;
  if (error instanceof Anthropic.AuthenticationError) return 'Claude rejected the API key. Check ANTHROPIC_API_KEY in the server settings.';
  if (error instanceof Anthropic.PermissionDeniedError) return 'This API key is not allowed to do that. Check it in the Claude Console.';
  if (error instanceof Anthropic.NotFoundError) return 'The Claude model was not found. Check CLAUDE_MODEL in the server settings.';
  if (error instanceof Anthropic.RateLimitError) return 'Claude is limiting requests, or your spend limit is reached. Wait a minute, then try again.';
  if (error instanceof Anthropic.BadRequestError) return 'Claude refused the request. Check your credit balance and that web search is on in the Claude Console.';
  if (error instanceof Anthropic.APIConnectionError) return 'Could not reach Claude. Try again.';
  if (error instanceof Anthropic.APIError) return 'Claude had a problem. Try again in a minute.';
  return 'Something went wrong. Try again.';
}

let client;
function askClaude(params) {
  client ??= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: 5 * 60 * 1000 });
  return client.messages.create(params);
}

const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

/** Read a request body into clean items, or return { error }. */
function readRequest(body) {
  const items = Array.isArray(body?.items) ? body.items : [];
  if (!items.length || items.length > MAX_ITEMS) return { error: 'Choose at least one category.' };
  const clean = [];
  for (const raw of items) {
    const item = {
      id: text(raw?.id, 40),
      name: text(raw?.name, 100),
      prompt: text(raw?.prompt, 1000),
      difficulty: DIFFICULTIES.includes(raw?.difficulty) ? raw.difficulty : 'Medium',
      facts: text(raw?.facts, 6000),
      personal: raw?.personal === true,
      final: raw?.final === true
    };
    if (!item.id || clean.some(other => other.id === item.id)) return { error: 'The request was not valid.' };
    if (!item.name) return { error: 'Give every category a name first.' };
    if (item.personal && !item.facts) return { error: `Type some facts for “${item.name}” first.` };
    if (raw.slot !== undefined) {
      if (!Number.isInteger(raw.slot) || raw.slot < 1 || raw.slot > CLUES_PER_CATEGORY) return { error: 'The request was not valid.' };
      item.slot = item.final ? undefined : raw.slot;
      item.keep = (Array.isArray(raw.keep) ? raw.keep : []).slice(0, CLUES_PER_CATEGORY)
        .map(c => ({ clue: text(c?.clue, 1000), answer: text(c?.answer, 300) }));
    }
    clean.push(item);
  }
  const used = (Array.isArray(body.used) ? body.used : []).slice(0, 300).map(answer => text(answer, 300)).filter(Boolean);
  return { items: clean, used };
}

function createAiRouter({ ask = askClaude, auth = requireHost, env = process.env, now = Date.now, log = console } = {}) {
  const router = express.Router();
  const jobs = new Map();
  const waiting = [];
  let active = 0;
  let day = '';
  let spent = 0;

  // Only Sonnet and Haiku, so a setting cannot make games expensive by accident
  const allowed = (name, fallback) => (/^claude-(sonnet|haiku)-/.test(name ?? '') ? name : fallback);
  const model = () => allowed(env.CLAUDE_MODEL, DEFAULT_MODEL);
  const checkModel = () => allowed(env.CLAUDE_CHECK_MODEL, DEFAULT_CHECK_MODEL);
  const limit = () => {
    const n = Number(env.DAILY_GENERATION_LIMIT);
    return Number.isInteger(n) && n > 0 ? n : DEFAULT_LIMIT;
  };
  const left = () => {
    const today = new Date(now()).toISOString().slice(0, 10);
    if (today !== day) { day = today; spent = 0; }
    return Math.max(0, limit() - spent);
  };

  function pump() {
    while (active < MAX_ACTIVE && waiting.length) {
      active++;
      waiting.shift()().finally(() => { active--; pump(); });
    }
  }

  async function run(job, entry, item, startedOn) {
    let answered = false;
    let searches = 0;
    const writer = createClueWriter({
      model: model(),
      checkModel: checkModel(),
      ask: async params => {
        const response = await ask(params);
        answered = true;
        entry.cost += costOf(response);
        searches += response.usage?.server_tool_use?.web_search_requests ?? 0;
        return response;
      }
    });
    try {
      entry.clues = await writer.generate(item, job.used, (step, error) => {
        if (step !== 'unchecked') { entry.step = step; return; }
        log.warn(`[ai] A check did not finish: ${error?.name} ${error?.status ?? ''}`);
        entry.note = `The check did not finish, so look these over. ${explain(error)}`;
      });
      entry.status = 'done';
    } catch (error) {
      // Names and status codes only: messages and requests can carry the host's text
      log.warn(`[ai] A category failed: ${error?.name} ${error?.status ?? ''}`);
      entry.status = 'failed';
      entry.error = explain(error);
      // Claude never answered, so this one does not count towards today's limit
      if (!answered && startedOn === day) spent = Math.max(0, spent - 1);
    }
    log.info?.(`[ai] ${item.final ? 'final' : item.slot ? 'one clue' : 'category'}, ${item.difficulty}: ${searches} searches, about $${entry.cost.toFixed(3)}`);
    entry.step = null;
    job.touched = now();
  }

  router.use(auth);

  router.get('/status', (req, res) => {
    res.json({ ready: !!env.ANTHROPIC_API_KEY, model: model(), checkModel: checkModel(), limit: limit(), left: left() });
  });

  router.post('/jobs', (req, res) => {
    if (!env.ANTHROPIC_API_KEY) {
      return res.status(503).json({ error: 'AI is not set up. Add ANTHROPIC_API_KEY to the server settings.' });
    }
    const { error, items, used } = readRequest(req.body);
    if (error) return res.status(400).json({ error });
    // The page picks the id, so when it sends a request again after a lost connection it gets the same job, not a second bill
    const id = /^[\w-]{16,64}$/.test(req.body.id) ? req.body.id : randomUUID();
    if (jobs.has(id)) return res.status(202).json({ id, left: left() });
    if (items.length > left()) {
      return res.status(429).json({ error: `Today's limit leaves ${left()} generation${left() === 1 ? '' : 's'}, and this needs ${items.length}. The limit resets at midnight UTC.` });
    }
    spent += items.length;
    for (const [id, job] of jobs) {
      if (now() - job.touched > KEEP_MS && job.items.every(i => i.status === 'done' || i.status === 'failed')) jobs.delete(id);
    }
    const job = {
      used: new Map(used.map(answer => [answerKey(answer), answer])),
      items: items.map(({ id }) => ({ id, status: 'waiting', step: null, cost: 0 })),
      touched: now()
    };
    jobs.set(id, job);
    const startedOn = day;
    items.forEach((item, i) => waiting.push(() => {
      job.items[i].status = 'working';
      return run(job, job.items[i], item, startedOn);
    }));
    pump();
    res.status(202).json({ id, left: left() });
  });

  router.get('/jobs/:id', (req, res) => {
    const job = jobs.get(req.params.id);
    if (!job) return res.status(404).json({ error: 'The server restarted and lost this work. Generate it again.' });
    job.touched = now();
    res.json({ items: job.items, left: left() });
  });

  return router;
}

module.exports = { createAiRouter, explain };
