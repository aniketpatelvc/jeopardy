/** Every category the AI page has written, kept in this browser so it can be played again and its answers not repeated. */
import type { AiDraft, AiRow } from './aiGame';

export interface SavedCategory extends Pick<AiRow, 'name' | 'prompt' | 'personal' | 'facts' | 'clues'> {
  id: string; // The row's `entry`
  savedAt: number;
  playedAt?: number;
}

const FINAL = 'final';
const LIMIT = 500; // About 1 MB, well inside what a browser allows
const RECENT_ANSWERS = 200;

/** A Final category has one clue, the others five, so each only fits its own kind of row. */
export const fits = (saved: SavedCategory, rowId: string) => (saved.clues.length === 1) === (rowId === FINAL);

const isSaved = (c: any): c is SavedCategory =>
  !!c && typeof c.id === 'string' && typeof c.name === 'string' && typeof c.savedAt === 'number' && Array.isArray(c.clues) &&
  (c.clues.length === 1 || c.clues.length === 5) &&
  c.clues.every((k: any) => typeof k?.clue === 'string' && typeof k.answer === 'string' && ['verified', 'from_host', 'needs_review', 'approved'].includes(k.status) &&
    (k.source == null || (typeof k.source === 'string' && /^https?:\/\//.test(k.source))));

/** Reads the browser's archive or a backup file. Anything unreadable is left out. */
export function parseArchive(json: string | null): SavedCategory[] {
  try {
    const list = JSON.parse(json ?? '');
    return Array.isArray(list)
      ? list.filter(isSaved).map((c) => ({ ...c, prompt: String(c.prompt ?? ''), facts: String(c.facts ?? ''), personal: !!c.personal }))
      : [];
  } catch {
    return [];
  }
}

const newestFirst = (list: SavedCategory[]) => [...list].sort((a, b) => b.savedAt - a.savedAt).slice(0, LIMIT);

/** Bring the archive up to date with the draft: new categories are added, and later edits replace the saved copy. */
export function syncArchive(archive: SavedCategory[], draft: AiDraft, now: number): SavedCategory[] {
  let next = archive;
  for (const { id, entry, name, prompt, personal, facts, clues } of draft.rows) {
    if (!entry || clues.length !== (id === FINAL ? 1 : 5)) continue;
    const old = next.find((c) => c.id === entry);
    const saved: SavedCategory = { ...old, id: entry, savedAt: old?.savedAt ?? now, name, prompt, personal, facts, clues };
    if (!old) next = [saved, ...next];
    else if (JSON.stringify([old.name, old.prompt, old.personal, old.facts, old.clues]) !== JSON.stringify([name, prompt, personal, facts, clues])) {
      next = next.map((c) => (c === old ? saved : c));
    }
  }
  return next === archive ? archive : newestFirst(next);
}

export const markPlayed = (archive: SavedCategory[], entries: Array<string | undefined>, now: number) =>
  archive.map((c) => (entries.includes(c.id) ? { ...c, playedAt: now } : c));

/** Add a backup to what is here. A category in both keeps this browser's copy. */
export const mergeArchive = (archive: SavedCategory[], backup: SavedCategory[]) =>
  newestFirst([...new Map([...backup, ...archive].map((c) => [c.id, c])).values()]);

/** Answers from past games for new clues to stay clear of. Family categories are left out: their few facts have to be reused. */
export const pastAnswers = (archive: SavedCategory[]) =>
  archive.filter((c) => !c.personal).flatMap((c) => c.clues.map((k) => k.answer)).slice(0, RECENT_ANSWERS);

/** What a row becomes when a saved category is put in it. */
export const toRow = ({ id, name, prompt, personal, facts, clues }: SavedCategory): Partial<AiRow> =>
  ({ entry: id, name, prompt, personal, facts, clues, error: null, note: null });
