import * as React from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { CheckIcon, DownloadIcon, ExternalLinkIcon, HistoryIcon, Loader2Icon, PencilIcon, RefreshCwIcon, SparklesIcon, TriangleAlertIcon } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useWakeLock } from '@/hooks/useWakeLock';
import { useGame, useLibraryRoot } from '@/services/gameService';
import { getAiStatus, hostFetch, HostApiError, needsPasscode, savedPasscode, type AiStatus } from '@/services/hostApi';
import {
  activeRows, applyJob, buildGame, downloadGame, dropJob, FINAL, hasClues, jobRequest, newDraft, openWork, parseDraft, patchClue, patchRow, rowProblem,
  type AiClue, type AiDraft, type AiJob, type AiJobItem, type AiRow, type AiSettings, type ClueStatus,
} from '@/utils/aiGame';
import { markPlayed, parseArchive, pastAnswers, syncArchive, toRow, type SavedCategory } from '@/utils/aiArchive';
import { Page, StatusLine } from './admin/Page';
import { PasscodeDialog } from './PasscodeDialog';
import { RoomModeChoice } from './RoomMode';
import { SavedCategories } from './SavedCategories';

const DRAFT_KEY = 'jeopardy_ai_draft';
const ARCHIVE_KEY = 'jeopardy_ai_archive';
const POLL_MS = 2500;

const STEPS: Record<string, string> = { writing: 'Writing clues…', checking: 'Checking the answers…', rewriting: 'Rewriting clues that failed the check…' };
const STATUS: Record<ClueStatus, { label: string; variant: 'ok' | 'warn' | 'media' }> = {
  verified: { label: 'Verified', variant: 'ok' },
  from_host: { label: 'From host', variant: 'media' },
  approved: { label: 'Approved by you', variant: 'ok' },
  needs_review: { label: 'Needs review', variant: 'warn' },
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const message = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong. Try again.');
const sourceName = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return 'Source';
  }
};

/** Keeps the phone awake while clues are being written. */
function Awake() {
  useWakeLock();
  return null;
}

function useDraft() {
  const [draft, setDraft] = React.useState<AiDraft>(() => parseDraft(localStorage.getItem(DRAFT_KEY)));
  const [archive, setArchive] = React.useState<SavedCategory[]>(() => parseArchive(localStorage.getItem(ARCHIVE_KEY)));
  const [saved, setSaved] = React.useState(true);
  const saveArchive = React.useCallback((next: SavedCategory[]) => {
    setArchive(next);
    try {
      localStorage.setItem(ARCHIVE_KEY, JSON.stringify(next));
    } catch {
      setSaved(false);
    }
  }, []);
  React.useEffect(() => {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
      setSaved(true);
    } catch {
      setSaved(false);
    }
    // Read it again first: another tab may have added to it
    const stored = parseArchive(localStorage.getItem(ARCHIVE_KEY));
    const next = syncArchive(stored, draft, Date.now());
    if (next !== stored) saveArchive(next);
  }, [draft, saveArchive]);
  return { draft, setDraft, saved, archive, saveArchive };
}

function ClueCard({ clue, value, busy, disabled, onEdit, onRegenerate, onApprove }: {
  clue: AiClue; value: string; busy: boolean; disabled: boolean; onEdit: () => void; onRegenerate: () => void; onApprove: () => void;
}) {
  const { label, variant } = STATUS[clue.status];
  return (
    <li className="space-y-2 rounded-md border bg-field/40 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-display text-xl leading-none text-gold-bright">{value}</span>
        <Badge variant={variant}>
          {clue.status === 'needs_review' ? <TriangleAlertIcon aria-hidden /> : <CheckIcon aria-hidden />} {label}
        </Badge>
      </div>
      <p className="text-base leading-snug [overflow-wrap:anywhere]">{clue.clue}</p>
      <p className="text-base font-semibold leading-snug [overflow-wrap:anywhere]">Answer: {clue.answer}</p>
      {clue.reason && clue.status === 'needs_review' && <p className="text-[0.9375rem] leading-snug text-warn [overflow-wrap:anywhere]">{clue.reason}</p>}
      {clue.source && (
        <a href={clue.source} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 max-w-full items-center gap-1.5 text-[0.9375rem] underline underline-offset-4">
          <ExternalLinkIcon className="size-4 shrink-0" aria-hidden />
          <span className="truncate">Source: {sourceName(clue.source)}</span>
        </a>
      )}
      <div className="flex flex-wrap gap-2">
        {clue.status === 'needs_review' && (
          <Button size="sm" variant="correct" className="h-11" disabled={busy} onClick={onApprove}>
            <CheckIcon /> Approve
          </Button>
        )}
        <Button size="sm" variant="outline" className="h-11" disabled={busy} onClick={onEdit}>
          <PencilIcon /> Edit
        </Button>
        <Button size="sm" variant="outline" className="h-11" loading={busy} disabled={disabled} onClick={onRegenerate}>
          {!busy && <RefreshCwIcon />} Regenerate
        </Button>
      </div>
    </li>
  );
}

function RowCard({ row, title, values, target, progress, running, onChange, onGenerate, onReuse, onEdit, onRegenerate, onApprove }: {
  row: AiRow; title: string; values: string[]; target?: AiJob['targets'][number]; progress?: AiJobItem; running: boolean;
  onChange: (patch: Partial<AiRow>) => void; onGenerate: () => void; onReuse?: () => void; onEdit: (i: number) => void; onRegenerate: (i: number) => void; onApprove: (i: number) => void;
}) {
  const problem = rowProblem(row);
  const busy = !!target;
  const review = row.clues.filter((c) => c.status === 'needs_review').length;
  return (
    <section aria-label={title} className="space-y-4 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-xl uppercase leading-none">{title}</h2>
        {hasClues(row) && !busy && (
          <Badge variant={review ? 'warn' : 'ok'}>{review ? `${review} to review` : 'Ready'}</Badge>
        )}
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${row.id}-name`}>Category name</Label>
          <Input id={`${row.id}-name`} maxLength={100} value={row.name} disabled={busy} onChange={(e) => onChange({ name: e.target.value })} placeholder="90s Bollywood" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${row.id}-prompt`}>What to ask about (optional)</Label>
          <Input id={`${row.id}-prompt`} maxLength={1000} value={row.prompt} disabled={busy} onChange={(e) => onChange({ prompt: e.target.value })} placeholder="Easy, no actors" />
        </div>
      </div>
      <div className="flex min-h-11 items-center gap-3">
        <Switch id={`${row.id}-personal`} checked={row.personal} disabled={busy} onCheckedChange={(personal) => onChange({ personal })} />
        <Label htmlFor={`${row.id}-personal`} className="text-base normal-case leading-snug tracking-normal text-foreground">
          Personal or family: use only facts I type
        </Label>
      </div>
      {row.personal && (
        <div className="space-y-1.5">
          <Label htmlFor={`${row.id}-facts`}>Your facts</Label>
          <Textarea id={`${row.id}-facts`} maxLength={6000} className="min-h-32" value={row.facts} disabled={busy} onChange={(e) => onChange({ facts: e.target.value })} placeholder={'Grandma grew up in Pune.\nOur first dog was called Biscuit.'} />
          <p className="text-[0.9375rem] text-muted-foreground">Type at least one fact for each clue. They are sent to Claude, but never searched on the web.</p>
        </div>
      )}
      {row.error && !busy && <StatusLine tone="error">{row.error}</StatusLine>}
      {row.note && !busy && <StatusLine tone="warn" onDismiss={() => onChange({ note: null })}>{row.note}</StatusLine>}
      {busy && (
        <p role="status" className="flex items-center gap-2 text-base">
          <Loader2Icon className="size-5 animate-spin text-gold-bright" aria-hidden />
          {progress?.status === 'working' ? STEPS[progress.step ?? ''] ?? 'Starting…' : 'Waiting its turn…'}
        </p>
      )}
      {!busy && (
        <div className="flex flex-wrap items-center gap-3">
          <Button variant={hasClues(row) ? 'outline' : 'secondary'} disabled={running || !!problem} onClick={onGenerate}>
            <SparklesIcon /> {hasClues(row) ? 'Regenerate all' : row.error ? 'Try again' : 'Generate'}
          </Button>
          {onReuse && (
            <Button variant="ghost" onClick={onReuse}>
              <HistoryIcon /> Use a past one
            </Button>
          )}
          {problem && <span className="text-[0.9375rem] text-muted-foreground">{problem}</span>}
        </div>
      )}
      {row.clues.length > 0 && (
        <ol className="grid gap-3 md:grid-cols-2">
          {row.clues.map((clue, i) => (
            <ClueCard
              key={i}
              clue={clue}
              value={values[i]}
              busy={busy && (!target?.slot || target.slot === i + 1)}
              disabled={running || !!problem}
              onEdit={() => onEdit(i)}
              onRegenerate={() => onRegenerate(i)}
              onApprove={() => onApprove(i)}
            />
          ))}
        </ol>
      )}
    </section>
  );
}

function EditClueDialog({ clue, onClose, onSave }: { clue: AiClue; onClose: () => void; onSave: (clue: string, answer: string) => void }) {
  const [text, setText] = React.useState(clue.clue);
  const [answer, setAnswer] = React.useState(clue.answer);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Edit clue</DialogTitle>
          <DialogDescription>Your version is not checked again, so make sure it is right.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="space-y-1.5">
            <Label htmlFor="edit-clue">Clue</Label>
            <Textarea id="edit-clue" className="min-h-32" maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="edit-answer">Answer</Label>
            <Input id="edit-answer" maxLength={300} value={answer} onChange={(e) => setAnswer(e.target.value)} />
          </div>
        </DialogBody>
        <DialogFooter className="justify-end">
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button disabled={!text.trim() || !answer.trim()} onClick={() => onSave(text.trim(), answer.trim())}>
            Save and approve
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function AiCluesView() {
  const root = useLibraryRoot();
  const navigate = useNavigate();
  const { loadGameFromApi } = useGame();
  const { draft, setDraft, saved, archive, saveArchive } = useDraft();
  const [phonesOnly, setPhonesOnly] = React.useState<boolean>(!!useLocation().state?.phonesOnly);
  const [playing, setPlaying] = React.useState(false);
  const built = React.useRef<{ draft: AiDraft; game: ReturnType<typeof buildGame> } | null>(null);
  const [picking, setPicking] = React.useState<{ row: string | null } | null>(null); // The archive is open, for this row
  const [status, setStatus] = React.useState<AiStatus | null>(null);
  const [error, setError] = React.useState('');
  const [starting, setStarting] = React.useState(false);
  const [progress, setProgress] = React.useState<AiJobItem[]>([]);
  const [retry, setRetry] = React.useState<(() => void) | null>(null); // What to do again once the passcode is entered
  const [locked, setLocked] = React.useState(false); // A job is running, but following it needs the passcode again
  const [editing, setEditing] = React.useState<{ row: string; index: number } | null>(null);
  const [confirmReset, setConfirmReset] = React.useState(false);

  const rows = activeRows(draft);
  const { missing, review, ready } = openWork(draft);
  const running = starting || !!draft.job;
  const unwritten = rows.filter((row) => !hasClues(row));
  const nextUp = unwritten.filter((row) => !rowProblem(row));
  const setSettings = (patch: Partial<AiSettings>) => setDraft((d) => ({ ...d, settings: { ...d.settings, ...patch } }));

  const loadStatus = React.useCallback(() => {
    if (savedPasscode()) getAiStatus().then(setStatus, () => {});
  }, []);
  React.useEffect(loadStatus, [loadStatus]);

  // Follow the running job until every row has settled. It survives a reload or a locked phone: the server keeps working.
  const jobId = draft.job?.id;
  React.useEffect(() => {
    if (!jobId || locked) return;
    let stopped = false;
    let timer = 0;
    async function poll() {
      try {
        const { items, left } = await hostFetch<{ items: AiJobItem[]; left: number }>(`/api/ai/jobs/${jobId}`);
        if (stopped) return;
        setProgress(items);
        setDraft((d) => applyJob(d, jobId!, items));
        setStatus((s) => s && { ...s, left });
      } catch (err) {
        if (stopped) return;
        if (needsPasscode(err)) {
          setLocked(true);
          setRetry(() => () => setLocked(false));
          return;
        }
        if (err instanceof HostApiError && err.status === 404) {
          setDraft((d) => (d.job?.id === jobId ? dropJob(d, err.message) : d));
          return;
        }
        // Anything else is a dropped connection or a busy server: keep asking
      }
      timer = window.setTimeout(poll, POLL_MS);
    }
    void poll();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [jobId, locked, setDraft]);

  async function generate(targets: AiJob['targets']) {
    setError('');
    setStarting(true);
    try {
      const { id, left } = await hostFetch<{ id: string; left: number }>('/api/ai/jobs', { method: 'POST', body: jobRequest(draft, targets, pastAnswers(archive)) });
      setProgress([]);
      setDraft((d) => ({ ...targets.reduce((next, { row }) => patchRow(next, row, { error: null, note: null }), d), job: { id, targets } }));
      setStatus((s) => s && { ...s, left });
      if (!status) loadStatus();
    } catch (err) {
      if (needsPasscode(err)) setRetry(() => () => generate(targets));
      else setError(message(err));
    } finally {
      setStarting(false);
    }
  }

  /** The built game, the same one each time until the draft changes, so trying again does not save a second copy. */
  function currentGame() {
    if (built.current?.draft !== draft) built.current = { draft, game: buildGame(draft) };
    return built.current.game;
  }

  async function play() {
    setError('');
    setPlaying(true);
    try {
      const { id } = await hostFetch<{ id: string }>('/api/games', { method: 'POST', body: currentGame() });
      const code = await loadGameFromApi(id, { phonesOnly });
      saveArchive(markPlayed(syncArchive(archive, draft, Date.now()), rows.map((row) => row.entry), Date.now()));
      // The next game starts from empty categories. Written now, because leaving the page skips the usual save.
      try {
        localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...newDraft(), categories: draft.categories, settings: draft.settings }));
      } catch {
        // The old draft stays, which is harmless
      }
      navigate(root || `/host/${code}`);
    } catch (err) {
      if (needsPasscode(err)) setRetry(() => play);
      else setError(message(err));
      setPlaying(false);
    }
  }

  const inUse = new Set(draft.rows.flatMap((row) => (row.entry && hasClues(row) ? [row.entry] : [])));
  const valuesFor = (index: number) => (rows[index].id === FINAL ? ['Final'] : [1, 2, 3, 4, 5].map((n) => `$${n * (index < 6 ? 200 : 400)}`));
  const titleFor = (index: number) => (rows[index].id === FINAL ? 'Final Jeopardy' : `Category ${index + 1}${draft.categories === 12 ? (index < 6 ? ' · Jeopardy' : ' · Double Jeopardy') : ''}`);
  const editedClue = editing && draft.rows.find((r) => r.id === editing.row)?.clues[editing.index];

  return (
    <Page
      title="New game"
      subtitle="Name your categories. Claude writes the clues and checks each answer on the web."
      actions={
        <>
          <Button variant="outline" onClick={() => setPicking({ row: null })}>
            <HistoryIcon /> Past categories ({archive.length})
          </Button>
          <Button asChild variant="ghost">
            <Link to={root || '/'}>{root ? 'Back to host' : 'Home'}</Link>
          </Button>
        </>
      }
    >
      {running && <Awake />}
      <div className="space-y-5">
        {!saved && <StatusLine tone="warn">This browser could not save your draft. Keep this page open until you are done.</StatusLine>}
        {locked && (
          <StatusLine tone="warn">
            Clues are still being written. <button type="button" className="min-h-11 font-bold underline underline-offset-4" onClick={() => setRetry(() => () => setLocked(false))}>Enter the passcode</button> to see them.
          </StatusLine>
        )}
        {status && !status.ready && <StatusLine tone="error">AI is not set up. Add ANTHROPIC_API_KEY to the server settings.</StatusLine>}

        <section aria-label="Settings" className="space-y-4 rounded-lg border bg-card p-4">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="ai-title">Game title</Label>
              <Input id="ai-title" maxLength={100} value={draft.title} onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))} placeholder="Family game night" />
            </div>
            <div className="space-y-1.5">
              <Label id="ai-size">Categories, plus Final</Label>
              <ToggleGroup type="single" value={String(draft.categories)} disabled={running} aria-labelledby="ai-size" onValueChange={(v) => v && setDraft((d) => ({ ...d, categories: v === '12' ? 12 : 6 }))}>
                <ToggleGroupItem value="6">6</ToggleGroupItem>
                <ToggleGroupItem value="12">12</ToggleGroupItem>
              </ToggleGroup>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ai-difficulty">Difficulty</Label>
              <Select value={draft.settings.difficulty} onValueChange={(difficulty) => setSettings({ difficulty })}>
                <SelectTrigger id="ai-difficulty"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {['Easy', 'Medium', 'Hard'].map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ai-ages">Ages playing</Label>
              <Input id="ai-ages" maxLength={200} value={draft.settings.ages} onChange={(e) => setSettings({ ages: e.target.value })} placeholder="10 to 70" />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ai-avoid">Topics to avoid</Label>
            <Input id="ai-avoid" maxLength={1000} value={draft.settings.avoid} onChange={(e) => setSettings({ avoid: e.target.value })} placeholder="Politics, violence" />
          </div>
        </section>

        {rows.map((row, i) => (
          <RowCard
            key={row.id}
            row={row}
            title={titleFor(i)}
            values={valuesFor(i)}
            target={draft.job?.targets.find((t) => t.row === row.id)}
            progress={progress.find((p) => p.id === row.id)}
            running={running}
            onChange={(patch) => setDraft((d) => patchRow(d, row.id, patch))}
            onGenerate={() => generate([{ row: row.id }])}
            onReuse={archive.length ? () => setPicking({ row: row.id }) : undefined}
            onEdit={(index) => setEditing({ row: row.id, index })}
            onRegenerate={(index) => generate([row.id === FINAL ? { row: row.id } : { row: row.id, slot: index + 1 }])}
            onApprove={(index) => setDraft((d) => patchClue(d, row.id, index, { status: 'approved', reason: null }))}
          />
        ))}

        <section aria-label="Finish" className="space-y-4 rounded-lg border bg-card p-4">
          <div>
            <p className="mb-1.5 text-base">{rows.length - unwritten.length} of {rows.length} categories written</p>
            <Progress value={((rows.length - unwritten.length) / rows.length) * 100} aria-label="Categories written" />
          </div>
          {error && <StatusLine tone="error" onDismiss={() => setError('')}>{error}</StatusLine>}
          {unwritten.length > 0 && (
            <div className="space-y-2">
              <Button size="lg" className="max-sm:w-full" loading={running} disabled={!nextUp.length} onClick={() => generate(nextUp.map((row) => ({ row: row.id })))}>
                {!running && <SparklesIcon />} {running ? 'Writing…' : `Generate all (${nextUp.length})`}
              </Button>
              {!running && nextUp.length < unwritten.length && (
                <p className="text-[0.9375rem] text-muted-foreground">{plural(unwritten.length - nextUp.length, 'row')} still {unwritten.length - nextUp.length === 1 ? 'needs' : 'need'} a name or facts.</p>
              )}
            </div>
          )}
          {status && <p className="text-[0.9375rem] text-muted-foreground">{status.left} of {status.limit} generations left today. Each category or single clue uses one.</p>}
          {!!draft.cost && <p className="text-[0.9375rem] text-muted-foreground">This game has cost about ${draft.cost.toFixed(2)} in AI so far.</p>}
          {!root && ready && <RoomModeChoice phonesOnly={phonesOnly} onChange={setPhonesOnly} />}
          <div className="flex flex-wrap gap-3 border-t pt-4">
            <Button size="lg" className="max-sm:w-full" loading={playing} disabled={!ready || running} onClick={play}>
              Play this game
            </Button>
            <Button size="lg" variant="outline" className="max-sm:w-full" disabled={!ready || running || playing} onClick={() => navigate(`${root}/editor`, { state: { game: currentGame() } })}>
              <PencilIcon /> Open in Editor
            </Button>
            <Button size="lg" variant="outline" className="max-sm:w-full" disabled={!ready || running} onClick={() => downloadGame(currentGame())}>
              <DownloadIcon /> Download
            </Button>
            <Button size="lg" variant="ghost" className="max-sm:w-full" disabled={running} onClick={() => setConfirmReset(true)}>
              Start over
            </Button>
          </div>
          <p role="status" className="text-[0.9375rem] leading-snug text-muted-foreground">
            {ready
              ? root
                ? 'Every clue is ready. Playing replaces the game in this room. Players stay in, with scores reset to $0.'
                : 'Every clue is ready. Playing opens a room for your players to join.'
              : `Before you can play: ${[missing && `${plural(missing, 'row')} still to finish`, review && `${plural(review, 'clue')} to review`].filter(Boolean).join(', ')}.`}
          </p>
        </section>
      </div>

      {picking && (
        <SavedCategories
          row={picking.row}
          archive={archive}
          inUse={inUse}
          onChange={saveArchive}
          onClose={() => setPicking(null)}
          onUse={(category) => { setDraft((d) => patchRow(d, picking.row!, toRow(category))); setPicking(null); }}
        />
      )}

      <PasscodeDialog open={!!retry} onClose={() => setRetry(null)} onUnlocked={() => { loadStatus(); retry?.(); }} />

      {editing && editedClue && (
        <EditClueDialog
          clue={editedClue}
          onClose={() => setEditing(null)}
          onSave={(clue, answer) => {
            const changed = clue !== editedClue.clue || answer !== editedClue.answer;
            // The source backed the old wording, so it goes when the clue changes
            setDraft((d) => patchClue(d, editing.row, editing.index, { clue, answer, status: 'approved', reason: null, ...(changed && { source: null }) }));
            setEditing(null);
          }}
        />
      )}

      <Dialog open={confirmReset} onOpenChange={setConfirmReset}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Start over?</DialogTitle>
            <DialogDescription>This cannot be undone.</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <p className="text-base leading-snug">This clears every category and clue on this page. Written categories stay in Past categories.</p>
          </DialogBody>
          <DialogFooter className="justify-end">
            <DialogClose asChild>
              <Button variant="outline">Keep my draft</Button>
            </DialogClose>
            <Button variant="destructive" onClick={() => { setDraft(newDraft()); setConfirmReset(false); }}>
              Clear it
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Page>
  );
}
