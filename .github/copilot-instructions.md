# Patel Jeopardy - AI Copilot Instructions

## Project Overview
**Patel Jeopardy** is a full-stack application for hosting and playing Jeopardy! games. It consists of:
- **Backend**: Node.js/Express server (`app.js`) serving REST API and WebSocket events
- **Frontend**: React 18 + TypeScript + Vite (`client/src/`) with four distinct interfaces
- **Data Sources**: Clues are written by Claude through `/api/ai` (`server/lib/clueAI.js`). The server stores no games.
- **Current Branch**: `feature/v2-overhaul` - modernizing legacy AngularJS frontend to React/TypeScript

## Architecture

### Backend Structure
- **Entry**: `server/index.js` - Express server on port 3000, WebSocket support, API routes
- **Socket.IO Server**: `server/sockets/gameSocket.js` - Real-time game state management (v2)
  - Room-based architecture for multiple simultaneous games
  - 20+ event handlers for player and host actions
  - Automatic state broadcasting to all connected clients
  - Intelligent buzzer logic with lockouts and penalties
- **Server Structure** (`server/`):
  - `routes/index.js` - Root route handlers (legacy compatibility messages)
  - `sockets/gameSocket.js` - Socket.IO v2 event handlers

### Frontend Architecture (React v2)
Located in `client/src/`:
- **Entry Point**: `App.tsx` - React Router with hash-based routing (`/#/board`, `/#/play`, etc.)
- **Routing Context**: 
  - `/board` → `BoardView` - Game board display (cast-able screen for players)
  - `/play` → `PlayerView` - Individual player buzzer/scoring interface
  - `/host` → `HostView` - Host control panel for game management
  - `/dev` → `DeveloperView` - Testing harness (host + players in one window)
- **State Management**: `GameContext` in `gameService.tsx` - React Context API (no Redux)
  - `GameState` interface defines all game state
  - Methods: `joinGame()`, `buzz()`, `openClue()`, `handleJudgment()`, etc.
  - **Socket.IO Integration**: Real-time backend connection via `socket.io-client`
  - Connection status: `isConnected`, `currentPlayerId`
  - Automatic state synchronization via `gameState:update` events
- **Type Definitions**: `types.ts` - Core enums/interfaces:
  - `GamePhase` - States like BOARD, CLUE, DAILY_DOUBLE, FINAL_JEOPARDY, GAME_OVER
  - `BuzzerStatus` - IDLE, LOCKED, ARMED, WINNER, LOSER
  - `Player`, `Clue`, `Category`, `GameState` structures

### Key Data Flows
2. **Game State**: All components consume `GameContext` for real-time state via Socket.IO
   - Frontend emits actions: `host:openClue`, `player:buzz`, etc.
   - Backend updates state and broadcasts: `gameState:update`
   - All connected clients (host, players, board) receive updates instantly
3. **Buzzer Logic**: 
   - Host arms buzzers → `host:armBuzzers` → backend sets `buzzersOpen = true`
   - Player buzzes → `player:buzz` → backend validates timing, updates `activePlayerId`
   - Early buzz → backend applies penalty lockout (~3s default)
   - Backend broadcasts updated state to all clients

## Critical Patterns & Conventions

### React/TypeScript
- **Functional components only** - no class components
- **Hooks-based**: useState, useContext, useCallback for event handlers
- **Type safety required**: All props/state fully typed via `types.ts`
- **CSS**: Vite project uses inline Tailwind (no separate stylesheets for new components)
- **Router**: Hash-based routing (`HashRouter`), routes as top-level components

### Game Logic
- **Three Rounds**: Jeopardy (J100-J600), Double Jeopardy (DJ200-DJ2000), Final Jeopardy
- **Clue Value Handling**: J and DJ have fixed clue values; Daily Doubles/Final are custom wager amounts
- **Player Control**: Tracks who can pick next clue (control pin), passes to correct answerer
- **Score Management**: Context methods `handleJudgment(correct)`, `updateScore(playerId, delta)`

### Data Models (from `types.ts`)
**Critical**: Frontend types in `client/src/types.ts` MUST match backend enums in `server/sockets/gameSocket.js`
```typescript
// Shared across frontend/backend (keep in sync!)
enum GamePhase { BOARD, CLUE, DAILY_DOUBLE, FINAL_JEOPARDY, FINAL_REVEAL, GAME_OVER }
enum BuzzerStatus { IDLE, LOCKED, ARMED, WINNER, LOSER }
type GameRound = 'JEOPARDY' | 'DOUBLE_JEOPARDY' | 'FINAL_JEOPARDY'

interface GameState {
  gameId: string;
  phase: GamePhase;
  round: GameRound;
  categories: Category[];
  players: Player[];
  activeClueId: string | null;    // Currently displayed clue
  buzzersOpen: boolean;            // Host armed buzzers
  activePlayerId: string | null;   // Player who buzzed/has control
  buzzTimes?: Record<string, number>; // Reaction in ms by player, once a buzz is won
  earlyBuzzPenaltyDuration: number; // Default 3000ms
  dailyDoublePlayerId: string | null;
  dailyDoubleWager: number | null;
}

interface Player {
  id: string;                      // UUID generated on join
  name: string;
  score: number;
  buzzerStatus: BuzzerStatus;
  avatar: string;                  // DiceBear API URL
  lockedOutUntil: number;          // Timestamp for penalty end
  wager?: number;                  // Final Jeopardy wager
  finalAnswer?: string;
  isFinalAnswerJudged?: boolean;
}
```

**When modifying types**: Update BOTH `types.ts` and `gameSocket.js` enums simultaneously to avoid runtime errors.

## Development Workflow

### Local Setup
```bash
cd /workspaces/jeopardy
npm install              # Root dependencies (Express, Socket.IO, etc.)
cd client/src
npm install              # Client dependencies (React, Vite)
cd ../..
npm start                # Starts backend on port 3000
# In separate terminal, from client/src:
npm run dev              # Vite dev server on port 5173 (proxies API to port 3000)
```

**Important**: Frontend runs on port 5173, backend on port 3000. Vite proxies `/api/*` and `/media/*` requests to the Express backend. Socket.IO connects directly to port 3000.

### Build
```bash
cd client/src
npm run build            # Outputs to dist/
```

### Docker
```bash
docker build -t jeopardy .
docker run -p 3000:3000 jeopardy
```

### Key Files to Understand
- [server/index.js](server/index.js) - Express setup, static serving, route mounting, Socket.IO integration
- [server/sockets/gameSocket.js](server/sockets/gameSocket.js) - Socket.IO event handlers (v2)
- [server/routes/proxy.js](server/routes/proxy.js) - Media proxy
- [server/routes/index.js](server/routes/index.js) - Root route handlers (legacy compatibility)
- [client/src/App.tsx](client/src/App.tsx) - React Router entry, navigation
- [client/src/services/gameService.tsx](client/src/services/gameService.tsx) - State management with Socket.IO
- [client/src/types.ts](client/src/types.ts) - Central type definitions
- [client/src/components/\*.tsx](client/src/components) - UI views

## Common Tasks

### Adding a New UI Component
1. Create `.tsx` file in `client/src/components/` with functional component + TypeScript types
2. Import `useContext` to access `GameContext` for state
3. Use Tailwind classes inline for styling
4. Export and import in `App.tsx` or parent component

### Working with Socket.IO Events
Socket.IO integration is complete and functional:
- Frontend automatically connects via `socket.io-client` in `GameProvider` useEffect
- Socket URL: `VITE_SOCKET_URL` env var (defaults to `http://localhost:3000`)
- Backend handlers in `server/sockets/gameSocket.js` - all events follow `namespace:action` pattern
- **Event Naming Convention**: `player:buzz`, `host:openClue`, `gameState:update`
- State is stored in-memory in `games` Map (key = gameId) - **no persistence across restarts**
- Room-based isolation: Each game has separate Socket.IO room via `socket.join(gameId)`
- Broadcast pattern: `io.to(gameId).emit('gameState:update', game)` sends to all clients in room
- See [README_SOCKETS.md](README_SOCKETS.md) for complete event documentation

**Adding New Socket Events**:
1. Define handler in `server/sockets/gameSocket.js` with `socket.on('namespace:action', handler)`
2. Add emitter method in `client/src/services/gameService.tsx` using `socketRef.current.emit()`
3. Update `GameContextType` interface with new method signature
4. Broadcast updated state with `broadcastGameState(io, gameId)` at end of handler

## Missing Features from Legacy Version

The React v2 rewrite is functional for gameplay but lacks several features from the AngularJS version:

### ✅ COMPLETED
   - GamePreviewModal for previewing categories before loading
   - Integration with gameService.loadGameFromApi()
   - "Browse Games" button in HostView

   - Create new games with auto-generated template (J/DJ/FJ rounds)
   - Edit existing custom games
   - Save/Load functionality with completion validation
   - Import/Export JSON files
   - Delete custom games with confirmation
   - Daily Double checkbox for J/DJ rounds
   - Routes: `/editor` (new) and `/editor/:id` (edit)

3. **Between-Rounds Score Display** - ✓ Fully implemented
   - Added ROUND_END phase to GamePhase enum (frontend and backend)
   - Full-screen animated score ceremony on BoardView
   - Color-coded player scores (green/red)
   - Round-specific messaging
   - Streamlined button flow: End Round → displays scores → Start Next Round
   - Single button in HostView top bar handles round transitions
   - Socket events: host:endRound, host:continueFromRoundEnd

4. **Media Support in Clues** - ✓ Fully implemented
   - Image and audio rendering in HostView clue modal
   - Image and audio rendering in BoardView clue overlay
   - Graceful error handling for broken/missing media
   - Visual indicator on BoardView when media fails to load (red warning badge)
   - Purple media icon on HostView clue tiles indicating media presence
   - Auto-detection of audio files (mp3, wav, m4a, ogg) vs images
   - Native HTML5 audio controls for sound clues
   - Implemented: January 26, 2026

### 🟢 LOW Priority  
5. **Triple Stumper Indicators** - No "TS" badge on clues
6. **"Open Board" Button** - Host must manually navigate to `/board`

See [Implementation Plans](#implementation-plans) section below for detailed development guidance.

## Known Issues & TODOs
- **State Persistence**: Games Map is in-memory only - **server restart wipes all game state**
  - Consider Redis or DB for production
- **Authentication**: No auth/authorization for host role - anyone can control game
- **CORS**: Currently allows localhost:5173 and 3001-3003 in `server/index.js` - update for production domains
- **Avatar Generation**: Uses DiceBear API v7 - may break if API changes
- **Buzzer Timing**: Early buzz detection relies on client-side timestamps (`Date.now()`) - can be exploited with clock manipulation
- **Production Config**: Basic production config added (compression, trust proxy) - consider adding rate limiting, helmet.js, etc.

## Architecture Decisions to Preserve
- **Hash-based routing** (`HashRouter`): Simplifies SPA deployment, no server-side routing config needed
- **React Context over Redux**: Single `GameProvider` wraps app, sufficient for moderate state complexity
  - Avoid adding Redux/Zustand without discussion - current pattern works well
- **Vite over Create React App**: Faster HMR, native ES modules, minimal config
- **Separate builds**: Frontend builds to `client/src/dist/`, backend serves from `public/`
- **No TypeScript in backend**: Backend is plain Node.js/Express - keep it that way for consistency
  - Types only enforced in frontend React code

## Debugging Tips
- **Socket not connecting**: Check browser console for `[Socket] ✓ Connected` message
  - Verify `VITE_SOCKET_URL` in `.env` matches backend URL
  - Check CSocket.IO connects to `http://localhost:3000` (backend port)
  - Check CORS origins in `server/index.js` include `http://localhost:5173` (Vite dev server)
- **API requests failing**: Check browser Network tab
  - Verify both backend (port 3000) and Vite (port 5173) are running
- **State not updating**: Look for `gameState:update` events in console
  - Use React DevTools to inspect GameContext values
  - Verify `broadcastGameState()` called after backend state changes
- **Buzzer not working**: Check player's `lockedOutUntil` timestamp in state
  - Early buzz penalty may still be active
  - Verify `buzzersOpen: true` in game state when host arms
- **Daily Double detection**: Backend checks `clue.isDailyDouble` when host opens clue
  - Auto-transitions to `DAILY_DOUBLE` phase
  - Check clue data structure has boolean `isDailyDouble` field
## Implementation Plans

Detailed plans for implementing missing features from the legacy version.

### Plan 3: Between-Rounds Score Display ✅ COMPLETED

**Status**: Fully implemented on January 26, 2026

**Implementation Summary**:
- Added `ROUND_END` phase to `GamePhase` enum (frontend and backend)
- Created socket events: `host:endRound`, `host:continueFromRoundEnd`
- Updated BoardView with full-screen animated score ceremony
- Consolidated round transition buttons in HostView
- Implemented smart button that changes based on phase:
  - During gameplay: "End Jeopardy Round" / "End Double Jeopardy" (yellow)
  - During ROUND_END: "Start Double Jeopardy" / "Start Final Jeopardy" (green)
- Auto-advancement to next round when continuing from score display

**Files Modified**:
- `client/src/types.ts` - Added ROUND_END phase
- `server/sockets/gameSocket.js` - Added ROUND_END phase and socket handlers
- `client/src/services/gameService.tsx` - Added endRound() and continueFromRoundEnd() methods
- `client/src/components/BoardView.tsx` - Added score display overlay
- `client/src/components/HostView.tsx` - Updated button logic for round transitions

---

### Plan 5: Media Support in Clues (HIGH)

**Objective**: Full-screen score ceremony after round ends

**Files to Modify**:
- `client/src/components/BoardView.tsx` - Add score display mode
- `server/sockets/gameSocket.js` - Add `host:endRound` event

**Implementation Steps**:
1. Add new GamePhase: `ROUND_END = 'ROUND_END'`
2. Update `types.ts`:
   ```typescript
   enum GamePhase {
     // ... existing
     ROUND_END = 'ROUND_END', // Between rounds, showing scores
   }
   ```
3. Add socket event `host:endRound`:
   - Backend transitions to `ROUND_END` phase
   - Broadcasts state update
4. In BoardView, detect phase:
   ```tsx
   {phase === GamePhase.ROUND_END && (
     <div className="h-full flex flex-col items-center justify-center bg-blue-900">
       <h1 className="text-6xl font-bold text-yellow-400 mb-12">
         {round === 'JEOPARDY' ? 'END OF JEOPARDY ROUND' : 'END OF DOUBLE JEOPARDY'}
       </h1>
       <div className="grid grid-cols-3 gap-8 max-w-5xl">
         {players.map(p => (
           <div key={p.id} className="text-center">
             <div className="text-3xl font-bold text-white mb-2">{p.name}</div>
             <div className={`text-6xl font-mono font-bold ${p.score < 0 ? 'text-red-400' : 'text-green-400'}`}>
               ${p.score}
             </div>
           </div>
         ))}
       </div>
     </div>
   )}
   ```
5. Add "Continue" button in HostView when `phase === ROUND_END`:
   - Triggers next round start (DJ or FJ)
6. Auto-transition after 5 seconds (optional)

---

### Plan 4: Minor Enhancements (LOW Priority)

**Triple Stumper Indicators**:
- Clue interface already supports `tripleStumper?: boolean`
- In HostView clue button, add badge:
  ```tsx
  {clue.tripleStumper && (
    <span className="absolute top-1 left-1 text-[9px] font-black bg-red-500 text-white px-1.5 py-0.5 rounded">TS</span>
  )}
  ```

**"Open Board" Button**:
- Add to HostView top bar:
  ```tsx
  <button onClick={() => window.open('/#/board', '_blank')}>
    Open Board in New Window
  </button>
  ```

**FJ Wagering Calculator Link**:
- In HostView Final Jeopardy phase, add link:
  ```tsx
  <a href={`http://www.j-archive.com/wageringcalculator.php?${buildQueryString(players)}`} 
     target="_blank" className="text-blue-500 underline">
    Optimal Wagering Calculator
  </a>
  ```
  Where `buildQueryString` formats player names and scores for J! Archive's calculator

---

## Development Priority Order

**Phase 1** (Critical for Real Gameplay): ✅ COMPLETED
2. ✅ Legacy game format converter utility - Implemented
3. ✅ Load game into active session - Implemented

**Phase 2** (Enable Custom Content): ✅ COMPLETED
5. ✅ Import/Export functionality - Implemented (JSON file handling)

**Phase 3** (Polish): ✅ COMPLETED
6. ✅ Between-rounds score display - Implemented (January 26, 2026)

**Phase 4** (Media Support): ✅ COMPLETED
7. ✅ Media rendering in clues - Implemented (January 26, 2026)
   - Image/audio display in HostView and BoardView
   - Graceful error handling for broken media
   - Visual indicators for media presence and failures

**Phase 5** (Minor Enhancements): 🔄 NEXT
8. Triple Stumper indicators (0.25 days) - NOT STARTED
9. "Open Board" button (0.1 days) - NOT STARTED
10. FJ Wagering Calculator link (0.15 days) - NOT STARTED

**Remaining Estimated Effort**: 0.5 days for complete feature parity

---
**Last Updated**: January 26, 2026 | **Branch**: feature/v2-overhaul
