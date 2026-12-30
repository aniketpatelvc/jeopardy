import * as React from 'react';
import { HandIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { useGame } from '@/services/gameService';
import { BuzzPad, type BuzzerState } from './jeopardy/buzzer';

/** For players waiting in the lobby: the rules in four lines, and a buzzer to practise on. Nothing here reaches the server. */
export function HowToPlay() {
  const { gameState: g } = useGame();
  const seconds = g.earlyBuzzPenaltyDuration / 1000;
  const rules: Array<[string, string]> = [
    ['Wait for green', seconds ? `Buzz before it lights and you are locked out for ${seconds} ${seconds === 1 ? 'second' : 'seconds'}.` : 'The buzzers open once the clue has been read.'],
    ['Buzz first, then answer', 'Say it out loud, as a question: “What is Paris?”'],
    ['Right wins, wrong loses', 'You gain or lose the value of the clue.'],
    ['Bet when asked', 'On a Daily Double and in Final Jeopardy, you choose how much to risk.'],
  ];
  return (
    <section aria-label="How to play" className="space-y-3">
      <h3 className="font-display text-2xl uppercase leading-none text-gold-bright text-shadow-hard">How to play</h3>
      <Practice />
      <ol className="grid gap-1 bg-grout p-1">
        {rules.map(([title, text], i) => (
          <li key={title} className="flex gap-4 bg-board-cell px-4 py-3 shadow-tile">
            <span className="w-4 shrink-0 font-display text-2xl leading-none text-white text-shadow-hard" aria-hidden>{i + 1}</span>
            <span>
              <span className="block font-ui text-lg font-bold uppercase leading-tight tracking-[0.04em] text-white">{title}</span>
              <span className="text-base leading-snug text-studio-200">{text}</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Practice() {
  const [state, setState] = React.useState<BuzzerState | null>(null); // null until the first try
  const [time, setTime] = React.useState(0);
  const lit = React.useRef(0);

  // It lights after a wait nobody can predict, like a host finishing the clue
  React.useEffect(() => {
    if (state !== 'waiting') return;
    const timer = window.setTimeout(() => {
      lit.current = performance.now();
      setState('armed');
    }, 1500 + Math.random() * 2500);
    return () => window.clearTimeout(timer);
  }, [state]);

  const press = (at: number) => {
    if (state === 'waiting') return setState('locked');
    setTime(Math.max(0, at - lit.current) / 1000);
    setState('winner');
  };
  const again = () => setState('waiting');

  if (!state) return <Button size="lg" variant="outline" className="w-full" onClick={again}><HandIcon /> Practice the buzzer</Button>;
  const hint = state === 'waiting' ? 'The host is reading. Wait for green…' : state === 'armed' ? 'Now!' : state === 'locked' ? 'Too early. Wait until it turns green.' : `${time.toFixed(2)} seconds. Can you beat it?`;
  return (
    <div className="border bg-studio-950 pb-3">
      <div className="flex h-80 flex-col"><BuzzPad state={state} hint={hint} onPress={press} /></div>
      <div className="px-4">
        <Button variant="outline" className="w-full" disabled={state === 'waiting' || state === 'armed'} onClick={again}>Try again</Button>
      </div>
    </div>
  );
}
