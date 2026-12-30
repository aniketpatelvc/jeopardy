import * as React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CheckIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, DownloadIcon, EllipsisIcon, ExternalLinkIcon, HistoryIcon, Loader2Icon, PencilIcon, PlayIcon, RefreshCwIcon, RotateCcwIcon, SparklesIcon, TriangleAlertIcon } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { cn } from '@/lib/utils';
import { useWakeLock } from '@/hooks/useWakeLock';
import { useGame, useLibraryRoot } from '@/services/gameService';
import { getAiStatus, hostFetch, HostApiError, needsPasscode, savedPasscode, type AiStatus } from '@/services/hostApi';
import {
  activeRows, applyJob, buildGame, downloadGame, dropJob, FINAL, hasClues, jobRequest, newDraft, openWork, parseDraft, patchClue, patchRow, rowProblem,
  type AiClue, type AiDraft, type AiJob, type AiJobItem, type AiRow, type AiSettings, type ClueStatus,
} from '@/utils/aiGame';
import { markPlayed, parseArchive, pastAnswers, syncArchive, toRow, type SavedCategory } from '@/utils/aiArchive';
import { Page, StatusLine } from './admin/Page';
import { ActionBar } from './host/parts';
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

/** The clue as it will look in the game, with what only the host needs under it. */
function ClueDialog({ clue, category, value, position, busy, disabled, onClose, onStep, onApprove, onEdit, onRegenerate }: {
  clue: AiClue; category: string; value: string; position: string; busy: boolean; disabled: boolean;
  onClose: () => void; onStep: (by: 1 | -1) => void; onApprove: () => void; onEdit: () => void; onRegenerate: () => void;
}) {
  const { label, variant } = STATUS[clue.status];
  const review = clue.status === 'needs_review';
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{category}</DialogTitle>
          <DialogDescription>{value} · {position}</DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div className="grid min-h-56 flex-1 place-content-center bg-board-screen px-6 py-8 text-center">
            <p className="font-clue text-[1.375rem] font-bold leading-[1.35] text-white text-shadow-hard [overflow-wrap:anywhere] sm:text-2xl">{clue.clue}</p>
          </div>
          <div className="space-y-2 p-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="min-w-0 text-xl font-semibold leading-snug [overflow-wrap:anywhere]"><span className="sr-only">Answer: </span>{clue.answer}</p>
              <Badge variant={variant === 'media' ? 'secondary' : variant}>
                {review ? <TriangleAlertIcon aria-hidden /> : <CheckIcon aria-hidden />} {label}
              </Badge>
            </div>
            {review && clue.reason && <p className="text-base leading-snug text-warn [overflow-wrap:anywhere]">{clue.reason}</p>}
            {clue.source && (
              <a href={clue.source} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 max-w-full items-center gap-1.5 text-base underline underline-offset-4">
                <ExternalLinkIcon className="size-4 shrink-0" aria-hidden />
                <span className="truncate">Source: {sourceName(clue.source)}</span>
              </a>
            )}
          </div>
        </div>
        <DialogFooter>
          {review && (
            <Button size="lg" variant="correct" className="w-full" disabled={busy} onClick={onApprove}>
              <CheckIcon /> Approve
            </Button>
          )}
          <div className="flex w-full gap-2">
            <Button variant="ghost" size="icon" aria-label="Previous clue" onClick={() => onStep(-1)}><ChevronLeftIcon /></Button>
            <Button variant="outline" className="flex-1 px-2" disabled={busy} onClick={onEdit}><PencilIcon /> Edit</Button>
            <Button variant="outline" className="flex-1 px-2" loading={busy} disabled={disabled} onClick={onRegenerate}>{!busy && <RefreshCwIcon />} New clue</Button>
            <Button variant="ghost" size="icon" aria-label="Next clue" onClick={() => onStep(1)}><ChevronRightIcon /></Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** One category as a piece of the board: just its name until it is written, then a value to tap for each clue. */
function CategoryTile({ row, title, values, target, progress, running, onChange, onGenerate, onReuse, onOpen }: {
  row: AiRow; title: string; values: string[]; target?: AiJob['targets'][number]; progress?: AiJobItem; running: boolean;
  onChange: (patch: Partial<AiRow>) => void; onGenerate: () => void; onReuse?: () => void; onOpen: (i: number) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const panel = React.useId();
  const problem = rowProblem(row);
  const busy = !!target;
  const written = hasClues(row);
  const note = busy
    ? progress?.status === 'working' ? STEPS[progress.step ?? ''] ?? 'Starting…' : 'Waiting its turn…'
    : [row.personal && 'Family facts', row.prompt.trim()].filter(Boolean).join(' · ');
  return (
    <section aria-label={title} className="grid content-start gap-1 bg-grout p-1">
      <div className="grid min-h-16 grid-cols-[2.75rem_minmax(0,1fr)_2.75rem] items-center bg-board-category shadow-tile">
        <span className="grid place-items-center">{busy && <Loader2Icon className="size-5 animate-spin text-studio-200" aria-hidden />}</span>
        <div className="py-1.5 text-center">
          <input
            aria-label={`${title} name`}
            id={`${row.id}-name`}
            maxLength={100}
            autoComplete="off"
            value={row.name}
            disabled={busy}
            onChange={(e) => onChange({ name: e.target.value })}
            placeholder={title}
            className="h-11 w-full rounded-md bg-transparent text-center font-display text-2xl uppercase leading-none tracking-[0.02em] text-white text-shadow-hard placeholder:text-studio-400"
          />
          {note && <p role={busy ? 'status' : undefined} className="truncate pb-1 text-[0.9375rem] leading-tight text-studio-200">{note}</p>}
        </div>
        <Button variant="ghost" size="icon" className="text-studio-200" aria-label={`${title} options`} aria-expanded={open} aria-controls={panel} disabled={busy} onClick={() => setOpen(!open)}>
          <EllipsisIcon />
        </Button>
      </div>
      {(written || busy) && (
        <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${values.length}, minmax(0, 1fr))` }}>
          {values.map((value, i) => {
            const clue = written ? row.clues[i] : undefined;
            const writing = busy && (!target?.slot || target.slot === i + 1);
            const review = clue?.status === 'needs_review';
            return (
              <button
                key={i}
                type="button"
                disabled={!clue || writing}
                onClick={() => onOpen(i)}
                aria-label={`${title}, ${value}: ${writing ? 'being written' : !clue ? 'not written yet' : STATUS[clue.status].label}`}
                className={cn(
                  'relative h-14 font-display text-xl leading-none',
                  clue && !writing ? 'cursor-pointer bg-board-cell text-gold text-shadow-hard shadow-tile hover:brightness-125 active:brightness-90' : 'bg-board-spent text-studio-400',
                  writing && 'animate-lamp bg-board-cell',
                )}
              >
                {value}
                {review && !writing && <TriangleAlertIcon className="absolute top-0.5 left-1/2 size-3.5 -translate-x-1/2 text-warn" aria-hidden />}
              </button>
            );
          })}
        </div>
      )}
      {row.error && !busy && <div className="bg-studio-900 p-2"><StatusLine tone="error">{row.error}</StatusLine></div>}
      {row.note && !busy && <div className="bg-studio-900 p-2"><StatusLine tone="warn" onDismiss={() => onChange({ note: null })}>{row.note}</StatusLine></div>}
      {open && !busy && (
        <div id={panel} className="space-y-4 bg-studio-900 p-3">
          <div className="space-y-1.5">
            <Label htmlFor={`${row.id}-prompt`}>Notes for the AI</Label>
            <Input id={`${row.id}-prompt`} maxLength={1000} autoComplete="off" value={row.prompt} onChange={(e) => onChange({ prompt: e.target.value })} placeholder="Easy, no actors" />
          </div>
          <div className="flex min-h-11 items-center gap-3">
            <Switch id={`${row.id}-personal`} checked={row.personal} onCheckedChange={(personal) => onChange({ personal })} />
            <Label htmlFor={`${row.id}-personal`} className="text-base normal-case leading-snug tracking-normal text-foreground">About us: use only facts I type</Label>
          </div>
          {row.personal && (
            <div className="space-y-1.5">
              <Label htmlFor={`${row.id}-facts`}>Your facts</Label>
              <Textarea id={`${row.id}-facts`} maxLength={6000} className="min-h-28" value={row.facts} onChange={(e) => onChange({ facts: e.target.value })} placeholder={'Grandma grew up in Pune.\nOur first dog was called Biscuit.'} />
              <p className="text-[0.9375rem] leading-snug text-muted-foreground">Give at least one fact per clue. They go to Claude but are never searched on the web.</p>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" className="flex-1 px-3" disabled={running || !!problem} onClick={() => { setOpen(false); onGenerate(); }}>
              {written ? <><RefreshCwIcon /> Rewrite all</> : <><SparklesIcon /> Write this one</>}
            </Button>
            {onReuse && <Button variant="outline" className="flex-1 px-3" onClick={() => { setOpen(false); onReuse(); }}><HistoryIcon /> Use a past one</Button>}
          </div>
        </div>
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
  const [viewing, setViewing] = React.useState<{ row: string; index: number } | null>(null);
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
      const code = await loadGameFromApi(id, { phonesOnly: !!draft.phonesOnly });
      saveArchive(markPlayed(syncArchive(archive, draft, Date.now()), rows.map((row) => row.entry), Date.now()));
      // The next game starts from empty categories. Written now, because leaving the page skips the usual save.
      try {
        localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...newDraft(), categories: draft.categories, settings: draft.settings, phonesOnly: draft.phonesOnly }));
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
  const valuesFor = (index: number) => (rows[index].id === FINAL ? ['Final Jeopardy'] : [1, 2, 3, 4, 5].map((n) => `$${n * (index < 6 ? 200 : 400)}`));
  const titleFor = (index: number) => (rows[index].id === FINAL ? 'Final Jeopardy' : `Category ${index + 1}`);
  const editedClue = editing && draft.rows.find((r) => r.id === editing.row)?.clues[editing.index];

  const board = rows.flatMap((row, i) => (hasClues(row) ? row.clues.map((clue, index) => ({ row: row.id, name: row.name, index, clue, value: valuesFor(i)[index] })) : []));
  const at = viewing ? board.findIndex((c) => c.row === viewing.row && c.index === viewing.index) : -1;
  const viewed = board[at];
  const step = (by: 1 | -1) => setViewing(board[(at + by + board.length) % board.length]);
  /** On to the next clue that needs a look, going round the board once, or back to the page when none is left. */
  const nextReview = (from: number) => {
    const next = [...board.slice(from + 1), ...board.slice(0, Math.max(from, 0))].find((c) => c.clue.status === 'needs_review');
    setViewing(next ? { row: next.row, index: next.index } : null);
  };

  const { difficulty, ages, avoid } = draft.settings;
  const unnamed = unwritten.length - nextUp.length;
  const written = rows.length - unwritten.length;
  // One button at a time: write, then review, then play
  const bar = running
    ? { note: `${written} of ${rows.length} written. You can lock your phone; the writing carries on.`, button: <Button size="xl" className="w-full" loading>Writing…</Button> }
    : nextUp.length
      ? {
          note: unnamed ? `${plural(unnamed, 'category', 'categories')} still ${unnamed === 1 ? 'needs' : 'need'} a name or facts.` : status && status.left < 10 && `${status.left} of ${status.limit} generations left today.`,
          button: <Button size="xl" className="w-full" onClick={() => generate(nextUp.map((row) => ({ row: row.id })))}><SparklesIcon /> Write {plural(nextUp.length, 'category', 'categories')}</Button>,
        }
      : review
        ? { note: 'Claude could not confirm these. Approve, edit or replace each one.', button: <Button size="xl" className="w-full" onClick={() => nextReview(-1)}>Review {plural(review, 'clue')}</Button> }
        : ready
          ? { note: root ? 'This replaces the game in the room. Players stay in, with scores reset to $0.' : 'Opens a room for your players to join.', button: <Button size="xl" className="w-full" loading={playing} onClick={play}>{!playing && <PlayIcon />} Play this game</Button> }
          : { note: unnamed === rows.length ? 'Type a name in each square to start.' : `${plural(missing, 'category', 'categories')} still ${missing === 1 ? 'needs' : 'need'} a name or facts.`, button: <Button size="xl" className="w-full" disabled><SparklesIcon /> Write clues</Button> };

  const tiles = (from: number, to: number) => (
    <div className="grid items-start gap-2 md:grid-cols-2 md:gap-4 xl:grid-cols-3">
      {rows.slice(from, to).map((row, n) => {
        const i = from + n;
        return (
          <CategoryTile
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
            onOpen={(index) => setViewing({ row: row.id, index })}
          />
        );
      })}
    </div>
  );
  const heading = 'text-center font-display text-2xl uppercase leading-none tracking-[0.02em] text-gold-bright text-shadow-hard';

  return (
    <Page
      title="New game"
      actions={
        <Button asChild variant="ghost" className="px-3">
          <Link to={root || '/'}>{root ? 'Back to host' : 'Home'}</Link>
        </Button>
      }
      footer={
        <ActionBar>
          <div className="mx-auto max-w-xl space-y-2">
            {error && <StatusLine tone="error" onDismiss={() => setError('')}>{error}</StatusLine>}
            {bar.note && <p role="status" className="text-center text-[0.9375rem] leading-snug text-muted-foreground">{bar.note}</p>}
            {bar.button}
          </div>
        </ActionBar>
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

        <section aria-label="Game settings" className="mx-auto max-w-xl">
          <details className="group">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
              <span className="min-w-0 truncate text-base text-studio-200">
                {[`${draft.categories} categories`, difficulty, ages.trim() && `ages ${ages.trim()}`, !root && (draft.phonesOnly ? 'phones only' : 'TV')].filter(Boolean).join(' · ')}
              </span>
              <span className="flex shrink-0 items-center gap-1 type-label">Change <ChevronDownIcon className="size-5 transition-transform group-open:rotate-180" aria-hidden /></span>
            </summary>
            <div className="space-y-4 border-b pt-3 pb-5">
              <ToggleGroup type="single" className="flex w-full" value={String(draft.categories)} disabled={running} aria-label="Game length" onValueChange={(v) => v && setDraft((d) => ({ ...d, categories: v === '12' ? 12 : 6 }))}>
                <ToggleGroupItem value="6">6 categories</ToggleGroupItem>
                <ToggleGroupItem value="12">12 categories</ToggleGroupItem>
              </ToggleGroup>
              {!root && <RoomModeChoice phonesOnly={!!draft.phonesOnly} onChange={(phonesOnly) => setDraft((d) => ({ ...d, phonesOnly }))} />}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="ai-difficulty">Difficulty</Label>
                  <Select value={difficulty} onValueChange={(d) => setSettings({ difficulty: d })}>
                    <SelectTrigger id="ai-difficulty"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {['Easy', 'Medium', 'Hard'].map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ai-ages">Ages playing</Label>
                  <Input id="ai-ages" maxLength={200} value={ages} onChange={(e) => setSettings({ ages: e.target.value })} placeholder="10 to 70" />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ai-avoid">Topics to avoid</Label>
                <Input id="ai-avoid" maxLength={1000} value={avoid} onChange={(e) => setSettings({ avoid: e.target.value })} placeholder="Politics, violence" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ai-title">Game title</Label>
                <Input id="ai-title" maxLength={100} value={draft.title} onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))} placeholder="AI game" />
              </div>
            </div>
          </details>
        </section>

        {draft.categories === 12 && <h2 className={heading}>Jeopardy round</h2>}
        {tiles(0, 6)}
        {draft.categories === 12 && (
          <>
            <h2 className={heading}>Double Jeopardy round</h2>
            {tiles(6, 12)}
          </>
        )}
        <div className="mx-auto max-w-xl pt-2 [&>div]:grid-cols-1">{tiles(rows.length - 1, rows.length)}</div>

        <details className="mx-auto max-w-xl">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-center gap-1 type-label text-studio-200 [&::-webkit-details-marker]:hidden">More <ChevronDownIcon className="size-5" aria-hidden /></summary>
          <div className="flex flex-wrap justify-center">
            <Button variant="ghost" className="px-3" onClick={() => setPicking({ row: null })}><HistoryIcon /> Past categories ({archive.length})</Button>
            <Button variant="ghost" className="px-3" disabled={!ready || running || playing} onClick={() => navigate(`${root}/editor`, { state: { game: currentGame() } })}><PencilIcon /> Open in Editor</Button>
            <Button variant="ghost" className="px-3" disabled={!ready || running} onClick={() => downloadGame(currentGame())}><DownloadIcon /> Download</Button>
            <Button variant="ghost" className="px-3" disabled={running} onClick={() => setConfirmReset(true)}><RotateCcwIcon /> Start over</Button>
          </div>
          {!!draft.cost && <p className="pt-2 text-center text-[0.9375rem] text-muted-foreground">This game has cost about ${draft.cost.toFixed(2)} in AI so far.</p>}
        </details>
      </div>

      {viewed && !editing && (
        <ClueDialog
          clue={viewed.clue}
          category={viewed.name}
          value={viewed.value}
          position={`clue ${at + 1} of ${board.length}`}
          busy={!!draft.job?.targets.some((t) => t.row === viewed.row && (!t.slot || t.slot === viewed.index + 1))}
          disabled={running}
          onClose={() => setViewing(null)}
          onStep={step}
          onApprove={() => { setDraft((d) => patchClue(d, viewed.row, viewed.index, { status: 'approved', reason: null })); nextReview(at); }}
          onEdit={() => setEditing({ row: viewed.row, index: viewed.index })}
          onRegenerate={() => { setViewing(null); void generate([viewed.row === FINAL ? { row: viewed.row } : { row: viewed.row, slot: viewed.index + 1 }]); }}
        />
      )}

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
            if (editedClue.status === 'needs_review') nextReview(at);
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
