/** The AI clue page's draft: what the host typed, the clues so far, and how they become a game in the editor's format. */

export type ClueStatus = 'verified' | 'from_host' | 'needs_review' | 'approved';

export interface AiClue {
  clue: string;
  answer: string;
  source: string | null;
  status: ClueStatus;
  reason: string | null; // Why it needs review
}

export interface AiRow {
  id: string; // 'c1' to 'c12', or 'final'
  name: string;
  prompt: string;
  personal: boolean;
  facts: string;
  clues: AiClue[];
  error: string | null;
  note: string | null;
  entry?: string; // The archived copy these clues are saved under
}

export interface AiSettings {
  difficulty: string;
  ages: string;
  avoid: string;
}

/** A job running on the server. Kept in the draft, so a reload picks it up again. */
export interface AiJob {
  id: string;
  targets: Array<{ row: string; slot?: number }>;
}

export interface AiDraft {
  version: 1;
  title: string;
  categories: 6 | 12;
  settings: AiSettings;
  rows: AiRow[];
  job: AiJob | null;
  cost?: number; // Estimated dollars spent on this draft
  phonesOnly?: boolean; // How the room will be played
}

export interface AiJobItem {
  id: string;
  status: 'waiting' | 'working' | 'done' | 'failed';
  step: string | null;
  clues?: AiClue[];
  error?: string;
  note?: string;
  cost?: number;
}

export const FINAL = 'final';
const CLUES = 5;
export const clueTotal = (row: AiRow) => (row.id === FINAL ? 1 : CLUES);

const newRow = (id: string): AiRow => ({ id, name: '', prompt: '', personal: false, facts: '', clues: [], error: null, note: null });

export const newDraft = (): AiDraft => ({
  version: 1,
  title: '',
  categories: 6,
  settings: { difficulty: 'Medium', ages: '', avoid: '' },
  rows: [...Array.from({ length: 12 }, (_, i) => newRow(`c${i + 1}`)), newRow(FINAL)],
  job: null,
});

export function parseDraft(json: string | null): AiDraft {
  try {
    const draft = JSON.parse(json ?? '');
    if (draft?.version === 1 && Array.isArray(draft.rows) && draft.rows.length === 13 && draft.settings) {
      // Clues written before the archive existed get an entry too, so they are archived like the rest
      return { ...draft, rows: draft.rows.map((row: AiRow) => (!row.entry && hasClues(row) ? { ...row, entry: `draft-${Date.now()}:${row.id}` } : row)) };
    }
  } catch {
    // No draft yet, or not one this version can read
  }
  return newDraft();
}

/** The rows in this game: rows 7 to 12 are kept, but unused, while the host has 6 categories chosen. */
export const activeRows = (draft: AiDraft) => draft.rows.filter((row, i) => row.id === FINAL || i < draft.categories);

export const hasClues = (row: AiRow) => row.clues.length === clueTotal(row);

/** Why a row cannot be generated yet, or null. */
export const rowProblem = (row: AiRow) =>
  !row.name.trim() ? 'Give it a category name.' : row.personal && !row.facts.trim() ? 'Type the facts to use.' : null;

/** What stands between this draft and a playable game. */
export function openWork(draft: AiDraft) {
  const rows = activeRows(draft);
  const missing = rows.filter((row) => !hasClues(row) || !row.name.trim()).length;
  const review = rows.flatMap((row) => row.clues).filter((clue) => clue.status === 'needs_review').length;
  return { missing, review, ready: missing === 0 && review === 0 };
}

/** The request for some rows, or for one clue of a row (slot counts from 1). */
export function jobRequest(draft: AiDraft, targets: AiJob['targets'], past: string[] = []) {
  const rows = activeRows(draft);
  const whole = new Set(targets.filter((t) => !t.slot).map((t) => t.row));
  return {
    settings: draft.settings,
    // Answers to stay clear of. Clues being replaced count too, so they do not come straight back, except in a personal
    // category, which only has the host's few facts to draw on.
    used: [...new Set([...rows.filter((row) => !(row.personal && whole.has(row.id))).flatMap((row) => row.clues.map((clue) => clue.answer)), ...past])],
    items: targets.map(({ row: id, slot }) => {
      const row = rows.find((r) => r.id === id)!;
      return {
        id,
        name: row.name,
        prompt: row.prompt,
        personal: row.personal,
        facts: row.personal ? row.facts : '',
        final: id === FINAL,
        ...(slot && { slot, keep: row.clues.filter((_, i) => i !== slot - 1).map(({ clue, answer }) => ({ clue, answer })) }),
      };
    }),
  };
}

const updateRow = (draft: AiDraft, id: string, change: (row: AiRow) => Partial<AiRow>): AiDraft => ({
  ...draft,
  rows: draft.rows.map((row) => (row.id === id ? { ...row, ...change(row) } : row)),
});

export const patchRow = (draft: AiDraft, id: string, patch: Partial<AiRow>) => updateRow(draft, id, () => patch);

export const patchClue = (draft: AiDraft, id: string, index: number, patch: Partial<AiClue>) =>
  updateRow(draft, id, (row) => ({ clues: row.clues.map((clue, i) => (i === index ? { ...clue, ...patch } : clue)) }));

/**
 * Take finished items into the draft. Each target leaves the job once handled, so a later poll cannot overwrite a clue the
 * host has edited since. A failed item leaves the row's earlier clues alone.
 */
export function applyJob(draft: AiDraft, jobId: string, items: AiJobItem[]): AiDraft {
  if (draft.job?.id !== jobId) return draft;
  let next = draft;
  const targets = draft.job.targets.filter((target) => {
    const item = items.find((i) => i.id === target.row);
    if (item?.status === 'failed') next = patchRow(next, target.row, { error: item.error ?? 'Something went wrong. Try again.' });
    else if (item?.status === 'done' && item.clues) {
      const { clues } = item;
      next = updateRow(next, target.row, (row) => ({
        clues: target.slot && row.id !== FINAL ? row.clues.map((clue, i) => (i === target.slot! - 1 ? clues[0] : clue)) : clues,
        error: null,
        note: item.note ?? null,
        // A rewritten category is a new one: the version it replaces stays in the archive
        ...(!target.slot && { entry: `${jobId}:${row.id}` }),
      }));
    } else return true;
    next = { ...next, cost: (next.cost ?? 0) + (item.cost ?? 0) };
    return false;
  });
  if (targets.length === draft.job.targets.length) return draft;
  return { ...next, job: targets.length ? { id: jobId, targets } : null };
}

/** The server no longer knows the job: whatever had not arrived has to be generated again. */
export function dropJob(draft: AiDraft, message: string): AiDraft {
  const lost = draft.job?.targets ?? [];
  return { ...lost.reduce((d, { row }) => patchRow(d, row, { error: message }), draft), job: null };
}

/** Pick where the Daily Doubles go: one in the first round, two in the second, never two in a category, never the two easiest clues. */
function dailyDoubles(round: 'J' | 'DJ', random: () => number) {
  const categories = [1, 2, 3, 4, 5, 6];
  return Array.from({ length: round === 'J' ? 1 : 2 }, () => {
    const [category] = categories.splice(Math.floor(random() * categories.length), 1);
    return `clue_${round}_${category}_${3 + Math.floor(random() * 3)}`;
  });
}

/** The approved clues in the editor's format. One round has no Double Jeopardy! keys at all, so the game skips to Final. */
export function buildGame(draft: AiDraft, random: () => number = Math.random, now: number = Date.now()) {
  if (!openWork(draft).ready) throw new Error('Some clues are missing or still need review.');
  const game: { id: string; game_title: string; game_comments: string; game_complete: boolean; [key: string]: any } = {
    id: `custom_${now}`,
    game_title: draft.title.trim() || 'AI game',
    game_comments: '',
    game_complete: true,
  };
  const doubles = new Set([...dailyDoubles('J', random), ...(draft.categories === 12 ? dailyDoubles('DJ', random) : [])]);
  activeRows(draft).forEach((row, i) => {
    const place = row.id === FINAL ? 'FJ_1' : i < 6 ? `J_${i + 1}` : `DJ_${i - 5}`;
    game[`category_${place}`] = { category_name: row.name.trim(), category_comments: '' };
    row.clues.forEach(({ clue, answer }, n) => {
      const key = `clue_${place}_${n + 1}`;
      game[key] = {
        clue_html: '',
        clue_text: clue,
        correct_response: answer,
        ...(doubles.has(key) && { daily_double: true }),
      };
    });
  });
  return game;
}

export const hasDoubleJeopardy = (game: object) => Object.keys(game).some((key) => /^(category|clue)_DJ_/.test(key));

export const downloadGame = (game: { id: string }) => downloadJson(game, `jeopardy_game_${game.id}.json`);

export function downloadJson(data: unknown, name: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
