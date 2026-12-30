import * as React from 'react';
import { ArrowLeftIcon, ArrowRightIcon, CheckIcon, Loader2Icon, PlayIcon, TvIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { useGame } from '@/services/gameService';
import { Signature } from '../jeopardy/signature';
import { RoomInvite } from '../RoomInvite';
import { ActionBar, Body } from './parts';

const heading = 'font-display text-3xl uppercase leading-none text-gold-bright text-shadow-hard';

/** From a loaded game to a started one: put the board on the TV, get the players in, start. */
export function LobbyView() {
  const { gameState: g } = useGame();
  const [tvDone, setTvDone] = React.useState(!!g.boardConnected); // A refresh with the TV already up goes on to the players
  if (!g.phonesOnly && !tvDone) return <TvStep onNext={() => setTvDone(true)} />;
  return <PlayersStep onTv={g.phonesOnly ? undefined : () => setTvDone(false)} />;
}

function TvStep({ onNext }: { onNext: () => void }) {
  const { gameState: g } = useGame();
  const steps = [
    <>On the TV or laptop, open <strong className="text-white [overflow-wrap:anywhere]">{window.location.host}</strong></>,
    <>Choose <strong className="text-white">Show on a TV</strong></>,
    <>Enter <strong className="font-display text-3xl leading-none tracking-[0.06em] text-gold">{g.gameId}</strong></>,
  ];
  return (
    <>
      <Body className="grid place-content-center px-5">
        <div className="max-w-md space-y-5">
          <h2 className={heading}>Put the board on your TV</h2>
          <ol className="grid gap-1 bg-grout p-1">
            {steps.map((step, i) => (
              <li key={i} className="flex min-h-16 items-center gap-4 bg-board-cell px-4 py-2 text-lg leading-snug text-studio-200 shadow-tile">
                <span className="font-display text-2xl text-white text-shadow-hard" aria-hidden>{i + 1}</span>
                <span className="min-w-0">{step}</span>
              </li>
            ))}
          </ol>
          <p className="text-base leading-snug text-muted-foreground">No browser on the TV? Open it on a laptop, then plug in or mirror the laptop.</p>
        </div>
      </Body>
      <ActionBar>
        <p role="status" className={`flex items-center justify-center gap-2 text-base ${g.boardConnected ? 'text-ok' : 'text-muted-foreground'}`}>
          {g.boardConnected ? <><CheckIcon className="size-5" aria-hidden /> The board is up</> : <><Loader2Icon className="size-5 animate-spin" aria-hidden /> Waiting for the board…</>}
        </p>
        <Button size="xl" variant={g.boardConnected ? 'default' : 'outline'} className="w-full" onClick={onNext}>
          {g.boardConnected ? <>Next: players <ArrowRightIcon /></> : 'Skip for now'}
        </Button>
      </ActionBar>
    </>
  );
}

function PlayersStep({ onTv }: { onTv?: () => void }) {
  const { gameState: g, startGame } = useGame();
  const count = g.players.length;
  return (
    <>
      <Body className="px-5 py-5">
        <div className="mx-auto max-w-md space-y-5 text-center">
          <h2 className={heading}>Get everyone in</h2>
          <p className="text-base leading-snug text-muted-foreground">
            {g.boardConnected ? 'Players scan the code on the TV, or this one.' : 'Players scan this with their phone camera.'} The game code is <strong className="text-gold">{g.gameId}</strong>.
          </p>
          <RoomInvite />
          <section aria-label="Players" aria-live="polite" className="space-y-2">
            <h3 className="type-label text-studio-200">{count ? `${count} ${count === 1 ? 'player' : 'players'} in` : 'Waiting for players…'}</h3>
            <ul className="flex flex-wrap justify-center gap-2">
              {g.players.map((p) => (
                <li key={p.id} className="flex min-h-12 max-w-full items-center border bg-podium px-3 py-1 font-ui text-base font-bold uppercase leading-tight tracking-[0.04em] [overflow-wrap:anywhere]">
                  <Signature id={p.id} name={p.name} className="h-10 w-24">{p.name}</Signature>
                </li>
              ))}
            </ul>
          </section>
          {onTv && !g.boardConnected && <Button variant="ghost" onClick={onTv}><ArrowLeftIcon /> <TvIcon /> Set up the TV</Button>}
        </div>
      </Body>
      <ActionBar>
        <p className="text-center text-[0.9375rem] leading-snug text-muted-foreground">{count ? 'Late players can still join after you start.' : 'No players yet. You can start and let them join later.'}</p>
        <Button size="xl" variant={count ? 'default' : 'outline'} className="w-full" onClick={startGame}><PlayIcon /> Start game</Button>
      </ActionBar>
    </>
  );
}
