import * as React from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { unlock } from '@/services/hostApi';
import { StatusLine } from './admin/Page';

/** Asks for the host passcode, then carries on with whatever needed it. */
export function PasscodeDialog({ open, onClose, onUnlocked }: { open: boolean; onClose: () => void; onUnlocked: () => void }) {
  const [passcode, setPasscode] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await unlock(passcode.trim());
      setPasscode('');
      onClose();
      onUnlocked();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not check the passcode.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Host passcode</DialogTitle>
          <DialogDescription>Needed to write clues with AI, and to save or delete games.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="contents">
          <DialogBody>
            <div className="space-y-1.5">
              <Label htmlFor="host-passcode">Passcode</Label>
              <Input id="host-passcode" type="password" autoComplete="current-password" autoFocus required value={passcode} onChange={(e) => setPasscode(e.target.value)} />
            </div>
            {error && <StatusLine tone="error">{error}</StatusLine>}
          </DialogBody>
          <DialogFooter>
            <Button type="submit" className="w-full" loading={busy} disabled={!passcode.trim()}>
              Continue
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
