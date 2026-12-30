import * as React from 'react';
import { EraserIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { addPoint, inkBox, parseInk, PAD_HEIGHT, PAD_WIDTH } from '@/utils/ink';

/** Each player's hand-drawn name by player id. It travels apart from the game state, so buzzes stay small and quick. */
export const SignatureContext = React.createContext<Record<string, string>>({});

const Lines = ({ ink, width = 5 }: { ink: string; width?: number }) => (
  <g fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round">
    {/* A single tap is a dot: a line of no length still draws its round caps */}
    {parseInk(ink).map((stroke, i) => <path key={i} d={`M${stroke.length > 1 ? stroke.map((p) => p.join(' ')).join('L') : `${stroke[0].join(' ')}h0`}`} />)}
  </g>
);

/** The player's drawn name, or `children` when they did not draw one. */
export function Signature({ id, name, left, className, children }: { id: string; name: string; left?: boolean; className?: string; children: React.ReactNode }) {
  const ink = React.useContext(SignatureContext)[id];
  if (!ink) return <>{children}</>;
  const box = inkBox(ink);
  return (
    <svg role="img" aria-label={name} viewBox={box} preserveAspectRatio={left ? 'xMinYMid' : undefined} className={cn('w-full min-w-0', className)}>
      {/* The same weight for a small signature as for a large one */}
      <Lines ink={ink} width={Number(box.split(' ')[3]) * 0.07} />
    </svg>
  );
}

/** Draw a name with a finger, a pen or a mouse. Always optional, since the typed name is what everyone can read. */
export function SignaturePad({ value, onChange }: { value: string; onChange: (ink: string) => void }) {
  const latest = React.useRef(value);
  latest.current = value;
  const pointer = React.useRef<number | null>(null);
  const draw = (e: React.PointerEvent<SVGSVGElement>, start: boolean) => {
    const box = e.currentTarget.getBoundingClientRect();
    const moves = start ? [] : e.nativeEvent.getCoalescedEvents?.() ?? [];
    let ink = latest.current;
    (moves.length ? moves : [e.nativeEvent]).forEach((m) => {
      ink = addPoint(ink, ((m.clientX - box.left) / box.width) * PAD_WIDTH, ((m.clientY - box.top) / box.height) * PAD_HEIGHT, start);
    });
    if (ink !== latest.current) onChange((latest.current = ink));
  };
  const stop = (e: React.PointerEvent) => {
    if (e.pointerId === pointer.current) pointer.current = null;
  };
  return (
    <div className="relative bg-grout p-1">
      <svg
        role="img"
        aria-label="Draw your name"
        viewBox={`0 0 ${PAD_WIDTH} ${PAD_HEIGHT}`}
        className="block w-full cursor-crosshair touch-none select-none bg-board-screen text-white"
        onPointerDown={(e) => {
          if (pointer.current !== null || e.button !== 0) return;
          pointer.current = e.pointerId;
          e.currentTarget.setPointerCapture(e.pointerId);
          draw(e, true);
        }}
        onPointerMove={(e) => e.pointerId === pointer.current && draw(e, false)}
        onPointerUp={stop}
        onPointerCancel={stop}
      >
        {value ? <Lines ink={value} /> : (
          <text x={PAD_WIDTH / 2} y={PAD_HEIGHT / 2 + 5} textAnchor="middle" className="pointer-events-none fill-studio-300 font-sans text-[15px]">Draw your name here</text>
        )}
      </svg>
      {value && (
        <Button type="button" variant="ghost" size="icon" className="absolute top-1 right-1 text-studio-200" aria-label="Clear drawing" onClick={() => onChange('')}>
          <EraserIcon />
        </Button>
      )}
    </div>
  );
}
