import React from 'react';
import { HashRouter, Routes, Route, Link, Outlet, useNavigate, useParams } from 'react-router-dom';
import { ArrowRightIcon, ChevronDownIcon, DoorOpenIcon, LibraryIcon, PencilIcon, TvIcon } from 'lucide-react';
import { createRoom, GameProvider } from './services/gameService';
import { useWakeLock } from './hooks/useWakeLock';
import BoardView from './components/BoardView';
import PlayerView from './components/PlayerView';
import HostView from './components/HostView';
import SeasonsView from './components/SeasonsView';
import SeasonDetailView from './components/SeasonDetailView';
import EditorView from './components/EditorView';
import AiCluesView from './components/AiCluesView';
import { VersionBadge } from './components/VersionBadge';
import { Button } from './components/ui/button';
import { Input } from './components/ui/input';
import { Label } from './components/ui/label';

const TestLab = import.meta.env.DEV || import.meta.env.VITE_ENABLE_LAB === 'true'
  ? React.lazy(() => import('./lab/TestLab'))
  : null;

function Home({ board = false }: { board?: boolean }) {
  const navigate = useNavigate();
  const [code, setCode] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');

  async function host() {
    setBusy(true);
    try {
      navigate(`/host/${await createRoom()}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create a game.');
      setBusy(false);
    }
  }

  return (
    <main className="h-full overflow-y-auto bg-stage text-foreground">
      <div className="mx-auto flex min-h-full max-w-md flex-col justify-center px-5 py-8">
        {/* Pieces of the board: square blue cells on black grout */}
        <div className="grid gap-1 bg-grout p-1 shadow-sheet">
          <h1 className="bg-board-screen px-4 py-7 text-center font-display text-[clamp(2.25rem,12vw,3.5rem)] uppercase leading-none text-white text-shadow-hard-lg shadow-tile">Jeopardy Pro</h1>
          <form className="space-y-3 bg-board-cell px-4 pt-4 pb-5 shadow-tile" onSubmit={e => {
            e.preventDefault();
            if (code.length === 4) navigate(`/${board ? 'board' : 'play'}/${code}`);
          }}>
            <Label htmlFor="code" className="justify-center text-lg text-white">{board ? 'Show the board for game' : 'Join with a game code'}</Label>
            <Input id="code" className="h-20 border-0 bg-studio-950 pl-[0.45em] text-center font-display text-5xl tracking-[0.45em] text-gold placeholder:text-studio-500 md:text-5xl"
              inputMode="numeric" autoComplete="off" required pattern="[0-9]{4}" maxLength={4} placeholder="0000"
              value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} />
            <Button type="submit" size="lg" className="w-full" disabled={busy || code.length !== 4}>
              {board ? 'Show the board' : 'Join a game'} <ArrowRightIcon />
            </Button>
          </form>
          {!board && (
            <Link to="/ai-clues" className="flex min-h-24 items-center justify-between gap-4 bg-board-cell px-5 py-4 shadow-tile hover:brightness-125 active:brightness-90">
              <span>
                <span className="block font-display text-[1.75rem] uppercase leading-tight text-white text-shadow-hard">Host a new game</span>
                <span className="text-base leading-snug text-studio-200">Name the categories. AI writes the clues.</span>
              </span>
              <ArrowRightIcon className="size-7 shrink-0 text-white" aria-hidden />
            </Link>
          )}
        </div>
        {board && <Button asChild variant="ghost" className="mt-4"><Link to="/">Back to home</Link></Button>}
        {!board && (
          <>
            <details className="mt-3">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-center gap-1 type-label text-studio-200 [&::-webkit-details-marker]:hidden">More <ChevronDownIcon className="size-5" aria-hidden /></summary>
            <nav className="grid grid-cols-2">
              <Button asChild variant="ghost" className="px-2"><Link to="/seasons"><LibraryIcon /> Browse games</Link></Button>
              <Button asChild variant="ghost" className="px-2"><Link to="/editor"><PencilIcon /> Editor</Link></Button>
              <Button asChild variant="ghost" className="px-2"><Link to={code.length === 4 ? `/board/${code}` : '/board'}><TvIcon /> Show the board</Link></Button>
              <Button variant="ghost" className="px-2" loading={busy} onClick={host}>{!busy && <DoorOpenIcon />} Empty room</Button>
            </nav>
            </details>
            {error && <p className="mt-3 text-center text-bad" role="alert">{error}</p>}
            {TestLab && <Link className="mt-4 self-center py-3 text-[0.9375rem] text-muted-foreground hover:underline" to="/lab">Multiplayer lab</Link>}
            <footer className="-mx-2 mt-4 flex flex-wrap items-center justify-center gap-x-4 text-center text-[0.8125rem] leading-5 text-muted-foreground">
              <span>
                Based on{' '}
                <a href="https://github.com/theGrue/jeopardy" target="_blank" rel="noopener" className="inline-block py-3 underline underline-offset-2 hover:text-foreground">theGrue/jeopardy</a>
                {' · Game data: '}
                <a href="https://www.j-archive.com/" target="_blank" rel="noopener" className="inline-block py-3 underline underline-offset-2 hover:text-foreground">J! Archive</a>
              </span>
              <VersionBadge compact />
            </footer>
          </>
        )}
      </div>
    </main>
  );
}

function NewRoom({ screen }: { screen: 'lab' | 'host' }) {
  const navigate = useNavigate();
  const request = React.useRef<Promise<string> | null>(null);
  const [error, setError] = React.useState('');
  React.useEffect(() => {
    let active = true;
    request.current ??= createRoom();
    request.current.then(code => {
      if (active) navigate(`/${screen}/${code}`, { replace: true });
    }, err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [navigate, screen]);
  return <main className="grid h-full place-content-center gap-4 text-center">
    <p role="status">{error || 'Creating a game…'}</p>
    <Link className="underline" to="/">Back to home</Link>
  </main>;
}

function AwakeOutlet() {
  useWakeLock();
  return <Outlet />;
}

function Room({ role, keepAwake }: { role: 'host' | 'board' | 'player'; keepAwake?: boolean }) {
  const { code } = useParams();
  // The lab embeds a real host route in an iframe alongside its simulated players.
  const awake = keepAwake && window.top === window;
  return (
    <GameProvider key={`${role}:${code}`} roomId={code} role={role}>
      {awake ? <AwakeOutlet /> : <Outlet />}
    </GameProvider>
  );
}

const library = (
  <>
    <Route path="seasons" element={<SeasonsView />} />
    <Route path="seasons/:seasonId" element={<SeasonDetailView />} />
    <Route path="editor/:id?" element={<EditorView />} />
    <Route path="ai-clues" element={<AiCluesView />} />
  </>
);

export default function App() {
  return (
    <HashRouter>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/play" element={<Home />} />
        <Route path="/board" element={<Home board />} />
        <Route path="/host" element={<NewRoom screen="host" />} />
        <Route element={<GameProvider><Outlet /></GameProvider>}>{library}</Route>
        <Route path="/board/:code" element={<Room role="board" />}><Route index element={<BoardView />} /></Route>
        <Route path="/play/:code" element={<Room role="player" keepAwake />}><Route index element={<PlayerView />} /></Route>
        <Route path="/host/:code" element={<Room role="host" keepAwake />}>
          <Route index element={<HostView />} />
          {library}
        </Route>
        {TestLab && <>
          <Route path="/lab" element={<NewRoom screen="lab" />} />
          <Route path="/lab/:code" element={<Room role="host" />}>
            <Route index element={<React.Suspense fallback={<p role="status">Opening the lab…</p>}><TestLab /></React.Suspense>} />
          </Route>
        </>}
        <Route path="*" element={<Home />} />
      </Routes>
    </HashRouter>
  );
}
