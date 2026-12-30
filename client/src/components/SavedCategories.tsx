import * as React from 'react';
import { DownloadIcon, Trash2Icon, UploadIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { fits, mergeArchive, parseArchive, type SavedCategory } from '@/utils/aiArchive';
import { downloadJson } from '@/utils/aiGame';
import { StatusLine } from './admin/Page';

const day = (time: number) => new Date(time).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

/** The archive of past categories. With a row, it offers the ones that fit it; without, it is only for looking and backing up. */
export function SavedCategories({ row, archive, inUse, onUse, onChange, onClose }: {
  row: string | null; archive: SavedCategory[]; inUse: Set<string>;
  onUse: (saved: SavedCategory) => void; onChange: (archive: SavedCategory[]) => void; onClose: () => void;
}) {
  const [search, setSearch] = React.useState('');
  const [removing, setRemoving] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const file = React.useRef<HTMLInputElement>(null);
  const needle = search.trim().toLowerCase();
  const shown = archive.filter((c) => (!row || (fits(c, row) && !inUse.has(c.id))) && (!needle || `${c.name} ${c.prompt}`.toLowerCase().includes(needle)));

  async function restore(picked?: File) {
    if (!picked) return;
    const backup = parseArchive(await picked.text().catch(() => null));
    if (!backup.length) return setResult({ tone: 'error', text: 'That file has no saved categories in it.' });
    const merged = mergeArchive(archive, backup);
    onChange(merged);
    setResult({ tone: 'ok', text: `Restored. You now have ${merged.length} saved.` });
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Past categories</DialogTitle>
          <DialogDescription>{row ? 'Reusing one is free. Its clues are not written again.' : 'Every category you write is kept here, in this browser.'}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <Input aria-label="Search past categories" className="shrink-0" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search" />
          {result && <StatusLine tone={result.tone}>{result.text}</StatusLine>}
          {shown.length === 0 && <p className="text-base text-muted-foreground">{needle ? 'Nothing matches.' : row ? 'No other saved categories fit here yet.' : 'Nothing saved yet.'}</p>}
          <ul className="space-y-3">
            {shown.map((c) => (
              <li key={c.id} className="space-y-2 rounded-md border bg-card p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-ui text-base font-bold uppercase leading-tight tracking-[0.04em] [overflow-wrap:anywhere]">{c.name || 'Untitled'}</p>
                </div>
                <p className="text-[0.9375rem] text-muted-foreground">{c.clues.length === 1 ? 'Final Jeopardy · ' : ''}Written {day(c.savedAt)} · {c.playedAt ? `Played ${day(c.playedAt)}` : 'Not played yet'}</p>
                <details className="text-[0.9375rem]">
                  <summary className="flex min-h-11 cursor-pointer items-center underline underline-offset-4">Show clues and answers</summary>
                  <ol className="list-decimal space-y-1.5 pl-5">
                    {c.clues.map((k, i) => <li key={i} className="leading-snug [overflow-wrap:anywhere]">{k.clue} <strong>{k.answer}</strong></li>)}
                  </ol>
                </details>
                <div className="flex flex-wrap gap-2">
                  {row && <Button size="sm" className="h-11" onClick={() => onUse(c)}>Use this category</Button>}
                  {!inUse.has(c.id) && (removing === c.id ? (
                    <Button size="sm" variant="destructive" className="h-11" onClick={() => onChange(archive.filter((a) => a.id !== c.id))}>Delete for good</Button>
                  ) : (
                    <Button size="sm" variant="ghost" className="h-11" aria-label={`Delete ${c.name}`} onClick={() => setRemoving(c.id)}><Trash2Icon /> Delete</Button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
          <div className="space-y-3 border-t pt-4">
            <p className="text-[0.9375rem] leading-snug text-muted-foreground">Browsers can clear saved data, and iPhones may do so after a week without a visit. Back up now and then.</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" disabled={!archive.length} onClick={() => downloadJson(archive, 'jeopardy_past_categories.json')}><DownloadIcon /> Back up</Button>
              <Button variant="outline" onClick={() => file.current?.click()}><UploadIcon /> Restore</Button>
              <input ref={file} type="file" accept=".json,application/json" className="hidden" aria-label="Backup file" onChange={(e) => { void restore(e.target.files?.[0]); e.target.value = ''; }} />
            </div>
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
