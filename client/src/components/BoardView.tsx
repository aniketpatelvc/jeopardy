import { Signature } from './jeopardy/signature';
import React from 'react';
import { Volume2Icon } from 'lucide-react';
import { useGameSounds } from '@/hooks/useGameSounds';
import { useGame } from '../services/gameService';
import { GamePhase } from '../types';
import { AnswerScreen, BoardGrid, ClueScreen, ControlBar, DailyDoubleScreen, FinalCategoryScreen, FinalRevealScreen, RoundBreakScreen, ScoreStrip, StandingsScreen, TvFrame, stripLayout } from './jeopardy/board';
import { answerCard, buzzTime, finalClue, findActive, playerById, roundName, toTv, usd } from '../utils/game';
import { RoomInvite } from './RoomInvite';

/**
 * The audience screen, drawn at 16:9 and letterboxed to the window. The scoreboard along the bottom and the
 * control bar can each be turned off by the host.
 */
const BoardView: React.FC = () => {
  const { gameState: g, isConnected } = useGame();
  const { blocked } = useGameSounds(g, true);
  const showScores = !!g.showScoresOnBoard;

  // A round that starts while this screen watches fills in; reopening the page or coming back from a clue does not
  const round = g.lobby || !g.categories.length ? null : g.round;
  const [filling, setFilling] = React.useState({ round, on: false });
  if (filling.round !== round) setFilling({ round, on: round !== null });
  else if (filling.on && g.phase !== GamePhase.BOARD) setFilling({ round, on: false });
  const control = g.showControl !== false ? playerById(g, g.controlPlayerId) : null;
  const answering = playerById(g, g.activePlayerId);
  const active = findActive(g);
  const tvPlayers = toTv(g.players);
  const isFinal = g.round === 'FINAL_JEOPARDY';
  const fj = finalClue(g);
  const answer = answerCard(g);

  const grid = (reserve: number) => (
    <BoardGrid
      fill={filling.on}
      categories={g.categories.map((c) => ({ id: c.id, title: c.title, clues: c.clues.map((k) => ({ id: k.id, value: k.value, done: k.isCompleted })) }))}
      reserve={reserve}
    />
  );
  // The screen that covers the board when a clue is picked: it grows out of the clue's tile
  const zoom = (screen: React.ReactNode) => {
    const cols = g.categories.length;
    const col = g.categories.findIndex((c) => c.id === active?.category.id);
    const clues = active?.category.clues ?? [];
    const row = clues.findIndex((k) => k.id === active?.clue.id);
    const from = isFinal ? undefined : { '--from-x': `${((col + 0.5) / cols - 0.5) * 100}%`, '--from-y': `${((row + 1.8) / (clues.length + 1.3) - 0.5) * 100}%`, '--from-size': 1 / cols };
    return (
      <>
        {!isFinal && <div aria-hidden className="h-full">{grid(showScores ? stripLayout(g.players.length).height : 0)}</div>}
        <div key={g.activeClueId} className="absolute inset-0 animate-clue-in" style={from as React.CSSProperties}>{screen}</div>
      </>
    );
  };
  const soundButton = blocked && (
    <button type="button" className="absolute right-[1.5cqw] top-[1.5cqh] z-10 flex min-h-11 cursor-pointer items-center gap-2 bg-gold-bright px-4 py-2 font-ui text-[max(1rem,2.6cqh)] font-bold uppercase tracking-[0.08em] text-gold-ink">
      <Volume2Icon className="size-[1.2em]" aria-hidden /> Turn on sound
    </button>
  );

  let main: React.ReactNode = null;
  let strip = false;
  let bar = false;

  if (g.lobby || (g.categories.length === 0 && g.phase !== GamePhase.GAME_OVER)) {
    const online = g.players.filter(p => p.isConnected);
    return (
      <main className="relative flex h-full flex-col overflow-y-auto bg-board-screen text-center [container-type:size]">
        {soundButton}
        {!isConnected && <p role="status" className="bg-incorrect p-1">Reconnecting to the server…</p>}
        <div className="my-auto flex items-center justify-center gap-[5vw] px-[4vw] py-[4vh] max-sm:portrait:flex-col">
          <div className="min-w-0">
            <h1 className="font-ui text-[min(7vh,5vw)] font-bold uppercase leading-tight tracking-[0.08em] text-studio-200 max-sm:portrait:text-2xl">Game code</h1>
            <p className="font-display text-[min(34vh,18vw)] leading-[1.2] tracking-[0.04em] text-gold-bright text-shadow-hard-lg max-sm:portrait:text-[27vw]">{g.gameId}</p>
          </div>
          <div className="flex max-w-[44vw] flex-col items-center gap-[2vh] text-[clamp(0.8125rem,2vw,3rem)] leading-tight max-sm:portrait:max-w-full max-sm:portrait:text-base">
            <RoomInvite board />
          </div>
        </div>
        <section className="flex max-h-[28%] shrink-0 flex-col gap-[1vh] border-t bg-studio-900 px-[4vw] py-[2vh] font-ui text-[clamp(0.875rem,3.5vh,4rem)] leading-tight" aria-live="polite">
          <h2 className="font-bold uppercase tracking-[0.06em] text-studio-200">
            {online.length ? `${online.length} ${online.length === 1 ? 'player' : 'players'} connected` : 'Waiting for players'}
          </h2>
          {!!online.length && <ul className="flex flex-wrap justify-center gap-x-[3vw] overflow-y-auto text-[1.35em] font-bold">
            {online.slice().reverse().map(p => <li className="flex items-center [overflow-wrap:anywhere]" key={p.id}><Signature id={p.id} name={p.name} className="h-[2em] w-[5em] text-white">{p.name}</Signature></li>)}
          </ul>}
        </section>
      </main>
    );
  } else {
    switch (g.phase) {
      case GamePhase.BOARD:
        if (isFinal && fj) {
          strip = showScores;
          main = <FinalCategoryScreen category={fj.category.title} note="Place your wagers" />;
        } else if (answer) {
          strip = showScores;
          main = <AnswerScreen category={answer.category} label={answer.label} answer={answer.answer} tone={answer.tone} headline={[answer.headline, answer.amount].filter(Boolean).join(' · ')} />;
        } else {
          strip = showScores;
          bar = !!control;
          main = grid((bar ? 6 : 0) + (strip ? stripLayout(g.players.length).height : 0));
        }
        break;
      case GamePhase.CLUE:
        if (active) {
          main = zoom(
            <ClueScreen
              category={active.category.title}
              label={isFinal ? 'Final Jeopardy' : usd(active.clue.value)}
              text={active.clue.question}
              media={active.clue.media}
              answering={answering?.name}
              time={buzzTime(g, g.activePlayerId)}
            />,
          );
        }
        strip = showScores;
        break;
      case GamePhase.DAILY_DOUBLE: {
        const dd = playerById(g, g.dailyDoublePlayerId);
        const wager = g.dailyDoubleWager;
        if (active && dd && wager !== null && wager !== undefined) {
          main = <ClueScreen category={active.category.title} label={`Daily Double · ${usd(wager)}`} text={active.clue.question} media={active.clue.media} answering={dd.name} />;
        } else {
          main = zoom(<DailyDoubleScreen caption={dd ? `${dd.name} · ${g.dailyDoubleSubmittedWager != null ? 'wager locked' : 'wagering'}` : undefined} />);
        }
        strip = showScores;
        break;
      }
      case GamePhase.ROUND_END: {
        const next = g.round === 'JEOPARDY' ? 'Double Jeopardy! is next' : 'Final Jeopardy! is next';
        main = showScores ? (
          <StandingsScreen title={`End of ${roundName(g.round)}`} subtitle={next} players={tvPlayers} flag="Leader" />
        ) : (
          <RoundBreakScreen title={`End of ${roundName(g.round)}`} next={next} />
        );
        break;
      }
      case GamePhase.FINAL_REVEAL: {
        if (answering) {
          const judged = !!answering.isFinalAnswerJudged;
          main = (
            <FinalRevealScreen
              name={answering.name}
              answer={answering.finalAnswer?.trim() ? answering.finalAnswer : undefined}
              wager={answering.wager ?? 0}
              verdict={judged && answering.finalAnswerCorrect !== undefined ? (answering.finalAnswerCorrect ? 'correct' : 'incorrect') : undefined}
              total={judged ? answering.score : undefined}
              correctResponse={g.finalResponse ?? undefined}
            />
          );
        } else if (fj) {
          main = <ClueScreen category={fj.category.title} label="Final Jeopardy" text={fj.clue.question} />;
        }
        break;
      }
      case GamePhase.GAME_OVER:
        main = <StandingsScreen title="Final scores" players={tvPlayers} flag="Winner" />;
        break;
    }
  }

  return (
    <div className="grid h-full w-full cursor-none select-none place-items-center bg-grout [container-type:size]">
      <TvFrame className="w-[min(100cqw,calc(100cqh*16/9))]">
        {soundButton}
        <div className="flex h-full flex-col">
          <div className="relative min-h-0 flex-1 overflow-hidden">{main}</div>
          {bar && control && <ControlBar name={control.name} />}
          {strip && (
            <ScoreStrip
              players={tvPlayers}
              controlId={g.showControl !== false ? g.controlPlayerId : null}
              answeringId={g.activePlayerId ?? (g.phase === GamePhase.DAILY_DOUBLE ? g.dailyDoublePlayerId : null)}
              attemptedIds={g.missedPlayerIds ?? []}
            />
          )}
        </div>
        {!isConnected && (
          <p role="status" className="absolute left-[1.5cqw] top-[1.5cqh] bg-incorrect px-[1.2cqw] py-[0.8cqh] font-ui text-[2.8cqh] font-bold uppercase tracking-[0.12em] text-white">
            Reconnecting to the host
          </p>
        )}
      </TvFrame>
    </div>
  );
};

export default BoardView;
