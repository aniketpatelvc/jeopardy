import type { Category, Clue, GameRound, GameState, Player } from '../types';

/** Pure selectors over the server's game state. Nothing here changes game rules. */

export const usd = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US')}`;

export const ordinal = (n: number) => {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};

export const roundName = (round: GameRound) => (round === 'JEOPARDY' ? 'Jeopardy!' : round === 'DOUBLE_JEOPARDY' ? 'Double Jeopardy!' : 'Final Jeopardy!');

export const allClues = (g: GameState): Clue[] => g.categories.flatMap((c) => c.clues);

export function findActive(g: GameState): { clue: Clue; category: Category } | null {
  if (!g.activeClueId) return null;
  for (const category of g.categories) {
    const clue = category.clues.find((c) => c.id === g.activeClueId);
    if (clue) return { clue, category };
  }
  return null;
}

export const cluesLeft = (g: GameState) => allClues(g).filter((c) => !c.isCompleted).length;

const ROUND_ORDER: GameRound[] = ['JEOPARDY', 'DOUBLE_JEOPARDY', 'FINAL_JEOPARDY'];

/** The round after this one. A loaded game skips rounds it has no categories for. null: the game ends here. */
export function nextRound(g: GameState): GameRound | null {
  const later = ROUND_ORDER.slice(ROUND_ORDER.indexOf(g.round) + 1);
  const loaded = g.loadedGame;
  return (loaded ? later.find((r) => (loaded.rounds[r] ?? 0) > 0) : later[0]) ?? null;
}

export const playerById = (g: GameState, id: string | null | undefined) => (id ? (g.players.find((p) => p.id === id) ?? null) : null);

export const sortedByScore = (ps: Player[]) => [...ps].sort((a, b) => b.score - a.score);

/** Ties share a rank, so seven players on $0 are all "4th" rather than 4th to 10th by join order. */
export const rankOf = (ps: Player[], id: string) => {
  const me = ps.find((p) => p.id === id);
  return me ? ps.filter((p) => p.score > me.score).length + 1 : 0;
};

export const isTied = (ps: Player[], id: string) => {
  const me = ps.find((p) => p.id === id);
  return !!me && ps.some((p) => p.id !== id && p.score === me.score);
};

/** Daily Double: a player may wager up to their score, or the highest clue value on the board if that is more. */
export const ddMax = (g: GameState, p: Player) => Math.max(p.score, g.round === 'JEOPARDY' ? 1000 : 2000);

export const maxFinalWager = (p: Player) => Math.max(0, p.score);

/** Locked in, for any player. The host has the amounts; boards and phones are told only that a player has locked one in. */
export const hasWager = (p: Player) => p.finalWagerLocked === true || (p.wager !== undefined && p.wager !== null);
export const hasAnswer = (p: Player) => p.finalAnswerLocked === true || (p.finalAnswer !== undefined && p.finalAnswer !== null);

/** A player's score before their Final Jeopardy verdict was applied. Keeps the reveal order stable while players are judged. */
export function preFinalScore(p: Player) {
  if (!p.isFinalAnswerJudged || p.finalAnswerCorrect === undefined) return p.score;
  const w = p.wager ?? 0;
  return p.finalAnswerCorrect ? p.score - w : p.score + w;
}

/** Final Jeopardy is revealed from the lowest score up. */
export const revealOrder = (ps: Player[]) => [...ps].sort((a, b) => preFinalScore(a) - preFinalScore(b));

export type DdStep = 'select' | 'wager' | 'clue';
export const ddStep = (g: GameState): DdStep => (!g.dailyDoublePlayerId ? 'select' : g.dailyDoubleWager === null || g.dailyDoubleWager === undefined ? 'wager' : 'clue');

/** Final Jeopardy steps: wagers (board), clue, reveal, finish. */
export type FinalStep = 'wagers' | 'clue' | 'reveal' | 'over';
export function finalStep(g: GameState): FinalStep | null {
  if (g.phase === 'GAME_OVER') return g.round === 'FINAL_JEOPARDY' ? 'over' : null;
  if (g.round !== 'FINAL_JEOPARDY') return null;
  if (g.phase === 'FINAL_REVEAL') return 'reveal';
  if (g.phase === 'CLUE') return 'clue';
  if (g.phase === 'BOARD') return 'wagers';
  return null;
}

/** The single Final Jeopardy category and clue. Loaded games and generated games use different ids, so read by position. */
export function finalClue(g: GameState): { clue: Clue; category: Category } | null {
  if (g.round !== 'FINAL_JEOPARDY') return null;
  const category = g.categories[0];
  const clue = category?.clues[0];
  return category && clue ? { category, clue } : null;
}

/** Seconds from the winner's buzzer turning green to their press. */
export function buzzDelaySeconds(g: GameState): number | null {
  const ms = g.activePlayerId ? g.buzzTimes?.[g.activePlayerId] : undefined;
  return ms === undefined ? null : ms / 1000;
}

/** A player's reaction time as shown beside their name, "(0.42s)", or nothing when they have not buzzed. */
export function buzzTime(g: GameState, playerId?: string | null) {
  const ms = playerId ? g.buzzTimes?.[playerId] : undefined;
  return ms === undefined ? '' : `(${(ms / 1000).toFixed(2)}s)`;
}

export type TvPlayer = { id: string; name: string; score: number };
export const toTv = (ps: Player[]): TvPlayer[] => ps.map(({ id, name, score }) => ({ id, name, score }));

/** Players who can still buzz on the open clue. */
export const canBuzz = (g: GameState) => g.players.filter((p) => p.isConnected !== false && !(g.missedPlayerIds ?? []).includes(p.id));

/** Players out of the open clue: one attempt per clue, so a miss keeps them out until the next clue. */
export const outIds = (g: GameState): string[] => (g.phase === 'CLUE' && g.round !== 'FINAL_JEOPARDY' ? (g.missedPlayerIds ?? []) : []);

/** What the answer card says, on the TV and on phones, or null when no clue has just ended. `meId` turns a name into "You". */
export function answerCard(g: GameState, meId?: string) {
  const reveal = g.lastReveal;
  if (!reveal) return null;
  const category = g.categories.find((c) => c.clues.some((clue) => clue.id === reveal.clueId));
  const clue = category?.clues.find((c) => c.id === reveal.clueId);
  const who = playerById(g, reveal.playerId);
  return {
    clueId: reveal.clueId,
    category: category?.title ?? '',
    label: reveal.dailyDouble ? `Daily Double · ${usd(reveal.amount)}` : clue ? usd(clue.value) : '',
    answer: reveal.answer,
    tone: !who ? ('quiet' as const) : reveal.correct ? ('ok' as const) : ('bad' as const),
    headline: !who ? 'Nobody got it' : `${who.id === meId ? 'You' : who.name} ${reveal.correct ? 'got it' : 'missed'}`,
    amount: who ? `${reveal.correct ? '+' : '-'}${usd(reveal.amount)}` : undefined,
  };
}
