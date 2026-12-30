import * as React from 'react';
import { CheckIcon, LockIcon, XIcon } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

export type BuzzerState = 'waiting' | 'armed' | 'sent' | 'winner' | 'slow' | 'locked' | 'out' | 'offline';

/** One look per buzzer state. Colour is never the only signal: every state has its own word, badge and icon. */
const states: Record<BuzzerState, { label: string; cap: string; ink: string; badge: React.ReactNode; icon?: React.ReactNode }> = {
  waiting: {
    label: 'Wait',
    cap: 'var(--color-studio-600)',
    ink: 'text-studio-200',
    badge: <Badge variant="wait">Buzzers closed</Badge>,
  },
  armed: {
    label: 'Buzz!',
    cap: 'var(--color-correct)',
    ink: 'text-white',
    badge: <Badge variant="ok">Buzzers open</Badge>,
  },
  sent: {
    label: 'Sent',
    cap: 'var(--color-gold-deep)',
    ink: 'text-gold-ink',
    badge: <Badge variant="warn">Checking</Badge>,
  },
  winner: {
    label: "You're up",
    cap: 'var(--color-gold-bright)',
    ink: 'text-gold-ink',
    badge: <Badge>You buzzed first</Badge>,
    icon: <CheckIcon className="size-[1em]" aria-hidden />,
  },
  slow: {
    label: 'Too slow',
    cap: 'var(--color-studio-800)',
    ink: 'text-studio-300',
    badge: <Badge variant="outline">Not this time</Badge>,
    icon: <XIcon className="size-[1em]" aria-hidden />,
  },
  locked: {
    label: 'Locked out',
    cap: 'var(--color-incorrect)',
    ink: 'text-white',
    badge: <Badge variant="bad">Penalty</Badge>,
    icon: <LockIcon className="size-[1em]" aria-hidden />,
  },
  out: {
    label: 'Out',
    cap: 'var(--color-studio-800)',
    ink: 'text-studio-300',
    badge: <Badge variant="outline">You answered</Badge>,
    icon: <XIcon className="size-[1em]" aria-hidden />,
  },
  offline: {
    label: 'Offline',
    cap: 'var(--color-studio-800)',
    ink: 'text-studio-300',
    badge: <Badge variant="warn">Reconnecting</Badge>,
  },
};

/**
 * The buzzer: a domed button in a black housing that sinks when pressed. The whole area takes the tap, not only the dome.
 * Only the waiting (early buzz) and armed states can be pressed. The full one fills the screen; the compact one (phones-only
 * rooms) is a wide button under the clue, or a column beside it when the phone is on its side.
 */
export function BuzzPad({ state, time, hint, short, onPress, compact }: { state: BuzzerState; time?: string; hint: string; short?: string; onPress?: (pressedAt: number) => void; compact?: boolean }) {
  const s = states[state];
  const press = state === 'waiting' || state === 'armed';
  const button = (
    <button
      type="button"
      disabled={!press}
      // On touch, not on release: how long someone holds the button must not count
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        const now = performance.now();
        onPress?.(e.timeStamp <= now && now - e.timeStamp < 1000 ? e.timeStamp : now);
      }}
      onClick={(e) => e.detail === 0 && onPress?.(performance.now())} // Keyboards and screen readers
      aria-label={time ? `${s.label} ${time}` : s.label}
      style={{ '--cap': s.cap } as React.CSSProperties}
      className={cn(
        'group grid w-full touch-manipulation select-none place-items-center enabled:cursor-pointer disabled:cursor-default',
        compact ? 'h-20 phone-landscape:h-auto phone-landscape:min-h-24 phone-landscape:flex-1' : 'min-h-0 flex-1 [container-type:size]',
      )}
    >
      <span
        className={cn(
          'buzzer-housing block',
          compact ? 'size-full rounded-[2.5rem] p-1.5 pb-3.5 [--rise:0.5rem]' : 'size-[min(94cqw,92cqh,30rem)] rounded-full p-[4cqmin] pb-[8cqmin] [--rise:4cqmin]',
          state === 'armed' && 'animate-armed',
        )}
      >
        <span
          className={cn(
            'buzzer-cap flex size-full items-center justify-center text-center font-display uppercase leading-none tracking-[0.02em] group-enabled:group-active:translate-y-[calc(var(--rise)*0.75)] group-enabled:group-active:[--rise:0.15rem]',
            compact ? 'gap-2 rounded-[2.1rem] text-3xl phone-landscape:flex-col' : 'flex-col gap-[2cqmin] rounded-[50%] px-[10cqmin] text-[min(17cqw,17cqh,5.5rem)]',
            s.ink,
          )}
        >
          {s.icon}
          {s.label}
          {time && <span className={cn('normal-case', compact ? 'text-2xl' : 'text-[0.6em]')}>{time}</span>}
        </span>
      </span>
    </button>
  );
  if (compact) {
    return (
      <div className="flex shrink-0 flex-col gap-2 bg-background p-3 phone-landscape:w-[34cqw] phone-landscape:max-w-72 phone-landscape:justify-center">
        {button}
        <p className="line-clamp-2 min-h-5 text-center text-[0.9375rem] leading-snug text-muted-foreground" aria-live="polite">
          {short ?? hint}
        </p>
      </div>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">
      <div className="flex justify-center">{s.badge}</div>
      {button}
      <p className="min-h-10 text-center text-[0.9375rem] leading-snug text-muted-foreground" aria-live="polite">
        {hint}
      </p>
    </div>
  );
}
