import * as React from 'react';
import { PenLineIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { useGame } from '@/services/gameService';
import type { Player } from '@/types';
import { SignatureContext, SignaturePad } from './jeopardy/signature';

/** While waiting for the game to start, a player can draw their name, or draw it again. */
export function SignName({ me }: { me: Player }) {
  const { signName } = useGame();
  const current = React.useContext(SignatureContext)[me.id] ?? '';
  const [draft, setDraft] = React.useState<string | null>(null);
  if (draft === null) {
    return (
      <Button variant="outline" onClick={() => setDraft('')}>
        <PenLineIcon /> {current ? 'Draw your name again' : 'Draw your name'}
      </Button>
    );
  }
  return (
    <div className="space-y-2">
      <SignaturePad value={draft} onChange={setDraft} />
      <div className="grid grid-cols-2 gap-2">
        <Button variant="outline" onClick={() => setDraft(null)}>Cancel</Button>
        <Button disabled={!draft} onClick={() => { signName(draft); setDraft(null); }}>Save</Button>
      </div>
    </div>
  );
}
