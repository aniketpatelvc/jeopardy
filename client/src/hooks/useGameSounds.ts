import * as React from 'react';

import { GamePhase } from '../types';
import type { GameState } from '../types';
import { audio, play, TUNE_SECONDS } from '../utils/sounds';
import type { Cue } from '../utils/sounds';

/** What just happened, worked out from two states in a row. */
function cueFor(was: GameState, g: GameState): Cue | null {
  if (g.lobby || !g.categories.length) return null;
  if (g.phase === GamePhase.GAME_OVER) return was.phase !== g.phase ? 'win' : null;
  if (was.lobby || !was.categories.length || was.round !== g.round) return g.round === 'FINAL_JEOPARDY' ? 'final' : 'board';
  if (g.phase === GamePhase.DAILY_DOUBLE && was.phase !== g.phase) return 'dailyDouble';
  if (g.phase === GamePhase.FINAL_REVEAL) {
    const judged = g.players.find((p) => p.isFinalAnswerJudged && !was.players.find((q) => q.id === p.id)?.isFinalAnswerJudged);
    return judged ? (judged.finalAnswerCorrect ? 'correct' : 'wrong') : null;
  }
  const reveal = g.lastReveal;
  if (reveal && reveal.until !== was.lastReveal?.until) {
    if (reveal.correct !== null) return reveal.correct ? 'correct' : 'wrong';
    return was.activePlayerId ? 'wrong' : 'timeUp'; // The last player left to try just missed, or nobody buzzed
  }
  if (g.phase !== GamePhase.CLUE) return null;
  if ((g.missedPlayerIds?.length ?? 0) > (was.missedPlayerIds?.length ?? 0)) return 'wrong';
  return g.activePlayerId && !was.activePlayerId ? 'buzz' : null;
}

/**
 * The game's sounds on this screen. One screen plays them, so a room full of phones does not echo: the TV, or the host's
 * device when there is none. `blocked` means the browser wants a tap on this page before it makes any sound.
 */
export function useGameSounds(g: GameState, here: boolean) {
  const on = here && g.sounds !== false;
  const [running, setRunning] = React.useState(false);

  React.useEffect(() => {
    const ctx = on ? audio() : null;
    if (!ctx) return;
    const update = () => setRunning(ctx.state === 'running');
    const wake = () => { if (ctx.state !== 'running') void ctx.resume().catch(() => {}); };
    update();
    wake();
    ctx.addEventListener('statechange', update);
    const events = ['pointerdown', 'touchend', 'keydown'] as const;
    events.forEach((e) => window.addEventListener(e, wake));
    document.addEventListener('visibilitychange', wake); // Phones suspend sound while the screen is locked
    return () => {
      ctx.removeEventListener('statechange', update);
      events.forEach((e) => window.removeEventListener(e, wake));
      document.removeEventListener('visibilitychange', wake);
    };
  }, [on]);

  const last = React.useRef(g);
  React.useEffect(() => {
    const was = last.current;
    last.current = g;
    const cue = on && was !== g ? cueFor(was, g) : null;
    if (cue) play(cue);
  }, [g, on]);

  // The thinking tune: over and over while a Daily Double wager is chosen, once (30 seconds) for the Final clue
  const wagering = g.phase === GamePhase.DAILY_DOUBLE && g.dailyDoubleWager == null;
  const final = g.round === 'FINAL_JEOPARDY' && g.phase === GamePhase.CLUE;
  React.useEffect(() => {
    if (!on || !running || !(wagering || final)) return;
    const lead = wagering ? 2 : 0.6; // After the Daily Double's own sound
    let stop = play('think', 0.45, lead);
    const again = wagering ? window.setInterval(() => { stop = play('think', 0.45, lead); }, TUNE_SECONDS * 1000) : 0;
    return () => {
      window.clearInterval(again);
      stop();
    };
  }, [on, running, wagering, final]);

  return { blocked: on && !running };
}
