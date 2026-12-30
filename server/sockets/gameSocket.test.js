const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createServer } = require('node:http');
const test = require('node:test');
const { Server } = require('socket.io');
const { io: connect } = require('socket.io-client');
const registerGame = require('./gameSocket');

async function setup(t, options, settings) {
  const http = createServer();
  const io = registerGame(new Server(http), options);
  const clients = [];
  t.after(() => {
    clients.forEach(c => c.disconnect());
    return io.close();
  });
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  const client = () => {
    const socket = connect(`http://127.0.0.1:${http.address().port}`, { reconnection: false, transports: ['websocket'] });
    clients.push(socket);
    return socket;
  };
  const host = client();
  const result = await (settings ? host.emitWithAck('game:create', { settings }) : host.emitWithAck('game:create'));
  assert.equal(result.ok, true);
  assert.match(result.gameId, /^\d{4}$/);
  return { io, client, host, ...result };
}

async function join(socket, gameId, role, credentials = {}) {
  const response = await socket.emitWithAck('game:join', { gameId, role, ...credentials });
  assert.equal(response.ok, true, response.reason);
  return response;
}

async function state(socket) {
  socket.emit('debug:getGameState', {});
  return (await once(socket, 'debug:gameState'))[0];
}

async function seat(socket, gameId, playerName) {
  await join(socket, gameId, 'player');
  socket.emit('player:join', { playerName });
  return (await once(socket, 'player:joined'))[0];
}

async function disconnect(io, client) {
  const closed = once(io.sockets.sockets.get(client.id), 'disconnect');
  client.disconnect();
  await closed;
}

// The latest state a board or phone was sent. The host's own round trip comes first, so every earlier host command has been processed.
function watch(socket) {
  let latest = null;
  socket.on('gameState:update', game => { latest = game; });
  return async host => {
    await state(host);
    socket.emit('sync:ping', {});
    await once(socket, 'sync:pong');
    return latest;
  };
}

function nextState(socket, accept) {
  return new Promise(resolve => {
    function check(game) {
      if (!accept(game)) return;
      socket.off('gameState:update', check);
      resolve(game);
    }
    socket.on('gameState:update', check);
  });
}

const clue = (id, extra = {}) => ({ id, categoryId: 'c1', value: 200, question: `Question ${id}`, answer: `Answer ${id}`, isDailyDouble: false, isCompleted: false, ...extra });
const sampleBoard = () => [{ id: 'c1', title: 'History', comment: 'A note', clues: [
  clue('a', { media: ['/media/a.jpg'] }),
  clue('b', { isDailyDouble: true, media: ['/media/b.mp3'] }),
  clue('c'),
  clue('d')
] }];
const allClues = game => game.categories.flatMap(category => category.clues);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Buzzers must be armed. Resolves once arbitration picked this player.
async function winBuzz(host, socket, playerId) {
  const won = nextState(host, game => game.activePlayerId === playerId);
  socket.emit('player:buzz', {});
  await won;
}

test('only the selected player’s active socket can change a Daily Double wager', { timeout: 5000 }, async t => {
  const { client, gameId, host, io } = await setup(t);
  const selected = client();
  const other = client();
  const { playerId, playerKey } = await seat(selected, gameId, 'Ana');
  const ben = await seat(other, gameId, 'Ben');

  host.emit('host:startRound', { gameId, round: 'JEOPARDY', categories: [{ clues: [{ id: 'dd', isDailyDouble: true }] }] });
  host.emit('host:openClue', { gameId, clueId: 'dd' });
  host.emit('host:setDailyDoubleConfig', { gameId, playerId, wager: null });
  const submit = (socket, amount) => socket.emitWithAck('player:submitDailyDoubleWager', { gameId, playerId, amount });
  assert.equal((await state(host)).dailyDoublePlayerId, playerId);
  assert.equal((await submit(selected, 400)).ok, true);
  assert.equal((await submit(other, 500)).ok, false);
  assert.equal((await other.emitWithAck('player:submitDailyDoubleWager', { amount: 500 })).ok, false);
  assert.equal((await state(host)).dailyDoubleSubmittedWager, 400);
  host.emit('host:setDailyDoubleConfig', { playerId: ben.playerId, wager: null });
  assert.equal((await state(host)).dailyDoubleSubmittedWager, null);
  host.emit('host:setDailyDoubleConfig', { playerId, wager: null });
  assert.equal((await state(host)).dailyDoublePlayerId, playerId);

  const reconnected = client();
  await join(reconnected, gameId, 'player', { playerKey });
  assert.equal((await submit(selected, 600)).ok, false);
  assert.equal((await state(host)).dailyDoubleSubmittedWager, null);
  await disconnect(io, selected);
  assert.equal((await submit(reconnected, 700)).ok, true);
  assert.equal((await state(host)).dailyDoubleSubmittedWager, 700);
});

test('Daily Double limits, confirmation, scoring and cancellation follow the current round', { timeout: 5000 }, async t => {
  const { client, gameId, host } = await setup(t);
  const player = client();
  const { playerId } = await seat(player, gameId, 'Ana');
  const categories = [{ clues: [{ id: 'dd', isDailyDouble: true }] }];
  const submit = amount => player.emitWithAck('player:submitDailyDoubleWager', { amount });
  const rejected = once(player, 'player:dailyDoubleWagerRejected');
  assert.equal((await submit(5)).ok, false);
  assert.equal((await rejected)[0].min, 5);
  for (const [round, max] of [['JEOPARDY', 1000], ['DOUBLE_JEOPARDY', 2000]]) {
    host.emit('host:startRound', { round, categories });
    host.emit('host:openClue', { clueId: 'dd' });
    assert.equal((await state(host)).phase, 'DAILY_DOUBLE');
    assert.equal((await submit(5)).ok, false);
    host.emit('host:setDailyDoubleConfig', { playerId, wager: null });
    assert.equal((await state(host)).dailyDoublePlayerId, playerId);
    for (const amount of [4, 5.5, '500', null, max + 1]) {
      const result = await submit(amount);
      assert.equal(result.ok, false);
      assert.equal(result.max, max);
    }
    assert.equal((await submit(5)).ok, true);
    assert.equal((await submit(max)).ok, true);
    const pending = await state(host);
    assert.equal(pending.dailyDoubleSubmittedWager, max);
    assert.equal(pending.dailyDoubleWager, null);
    if (round === 'JEOPARDY') {
      host.emit('host:setDailyDoubleConfig', { playerId, wager: max });
      assert.equal((await state(host)).dailyDoubleWager, max);
      assert.equal((await submit(100)).ok, false);
      host.emit('host:resolveDailyDouble', { correct: true });
    } else {
      host.emit('host:returnToBoard', {});
    }
    const board = await state(host);
    assert.equal(board.phase, 'BOARD');
    assert.equal(board.players[0].score, 1000);
    assert.equal(board.dailyDoubleSubmittedWager, null);
  }
});

test('host:loadGame resets scores, retains seats and settings, and stores fresh rounds across host refresh', { timeout: 5000 }, async t => {
  const { client, gameId, host, hostKey } = await setup(t);
  const { playerId } = await seat(client(), gameId, 'Maya');
  await seat(client(), gameId, 'Theo');
  host.emit('host:updateScore', { playerId, delta: 200 });
  assert.equal((await state(host)).sounds, true);
  host.emit('host:updateSettings', { settings: { showScoresOnBoard: true, sounds: false } });
  assert.equal((await state(host)).players[0].score, 200);

  const categories = title => [{ title, clues: [{ id: title, isCompleted: false }] }];
  const rounds = { JEOPARDY: categories('First'), DOUBLE_JEOPARDY: categories('Second'), FINAL_JEOPARDY: categories('Last') };
  const loaded = await host.emitWithAck('host:loadGame', { game: { title: 'Library' }, rounds });
  assert.deepEqual(loaded, { ok: true, players: 2, round: 'JEOPARDY' });
  host.disconnect();
  const returning = client();
  await join(returning, gameId, 'host', { hostKey });
  const game = await state(returning);
  assert.equal(game.loadedGame.title, 'Library');
  assert.equal(game.showScoresOnBoard, true);
  assert.equal(game.sounds, false);
  assert.equal(game.players[0].id, playerId);
  assert.deepEqual(game.players.map(p => [p.name, p.score, p.isConnected]), [['Maya', 0, true], ['Theo', 0, true]]);
  assert.deepEqual(game.categories, rounds.JEOPARDY);
  assert.equal(JSON.stringify(game).includes('Second'), false);

  returning.emit('host:startRound', { round: 'DOUBLE_JEOPARDY' });
  returning.emit('host:openClue', { clueId: 'Second' });
  returning.emit('host:skipClue', {});
  assert.equal((await state(returning)).categories[0].clues[0].isCompleted, true);
  for (const round of ['DOUBLE_JEOPARDY', 'FINAL_JEOPARDY']) {
    returning.emit('host:startRound', { round });
    assert.deepEqual((await state(returning)).categories, rounds[round]);
  }
  returning.emit('host:startRound', { round: 'JEOPARDY', categories: categories('Sample') });
  assert.equal((await state(returning)).loadedGame, null);
  returning.emit('host:startRound', { round: 'DOUBLE_JEOPARDY' });
  assert.deepEqual((await state(returning)).categories, []);

  const partial = await returning.emitWithAck('host:loadGame', { rounds: { DOUBLE_JEOPARDY: rounds.DOUBLE_JEOPARDY } });
  assert.equal(partial.round, 'DOUBLE_JEOPARDY');
  assert.equal((await returning.emitWithAck('host:loadGame', { rounds: {} })).ok, false);
  assert.deepEqual((await state(returning)).categories, rounds.DOUBLE_JEOPARDY);
  returning.emit('host:resetGame', { keepPlayers: true });
  const reset = await state(returning);
  assert.equal(reset.loadedGame, null);
  assert.deepEqual(reset.categories, []);
  assert.equal(reset.players.length, 2);
});

test('room isolation, credentials, answer filtering, locks and refresh across rounds', { timeout: 5000 }, async t => {
  const { client, gameId, host, hostKey } = await setup(t, { limit: 2 });
  const second = client();
  const other = await second.emitWithAck('game:create');
  assert.notEqual(other.gameId, gameId);
  assert.equal((await client().emitWithAck('game:create')).ok, false);
  assert.equal((await client().emitWithAck('game:join', { gameId: 'default', role: 'board' })).reason, 'Game not found.');
  assert.equal((await client().emitWithAck('game:join', { gameId, role: 'host', hostKey: other.hostKey })).ok, false);
  const board = client(), player = client();
  await join(board, gameId, 'board');
  await join(player, gameId, 'player');
  for (const socket of [second, board, player, client()]) {
    assert.equal((await socket.emitWithAck('host:endGame', { gameId })).ok, false);
    assert.equal((await socket.emitWithAck('debug:getGameState', { gameId })).ok, false);
  }
  assert.equal((await state(host)).phase, 'BOARD');
  player.emit('player:join', { playerName: 'Ana' });
  const [{ playerKey, playerId }] = await once(player, 'player:joined');
  host.emit('host:updateSettings', { settings: { locked: true } });
  assert.equal((await state(host)).locked, true);
  const updates = [player, board].map(socket => new Promise(resolve => {
    function loaded(game) {
      if (!game.loadedGame) return;
      socket.off('gameState:update', loaded);
      resolve(game);
    }
    socket.on('gameState:update', loaded);
  }));
  const round = [{ clues: [{ id: 'a', answer: 'Private response' }] }];
  assert.equal((await host.emitWithAck('host:loadGame', { rounds: { JEOPARDY: round, DOUBLE_JEOPARDY: round } })).ok, true);
  for (const game of await Promise.all(updates)) {
    assert.equal(game.gameId, gameId);
    assert.equal(game.players.length, 1);
    assert.equal('answer' in game.categories[0].clues[0], false);
    assert.equal(JSON.stringify(game).includes(playerKey), false);
    assert.equal(JSON.stringify(game).includes(hostKey), false);
  }
  const late = client();
  const initial = once(late, 'gameState:update');
  await join(late, gameId, 'player', { playerId });
  assert.equal('answer' in (await initial)[0].categories[0].clues[0], false);
  assert.equal((await late.emitWithAck('player:join', { playerName: 'Ben' })).ok, false);
  assert.equal((await join(client(), gameId, 'player', { playerKey })).playerId, playerId);
  host.disconnect();
  const refreshed = client();
  await join(refreshed, gameId, 'host', { hostKey });
  refreshed.emit('host:startRound', { round: 'DOUBLE_JEOPARDY' });
  refreshed.emit('host:endRound', {});
  refreshed.emit('host:continueFromRoundEnd', {});
  const game = await state(refreshed);
  assert.equal(game.phase, 'BOARD');
  assert.equal(game.round, 'DOUBLE_JEOPARDY');
  assert.equal(game.categories[0].clues[0].answer, 'Private response');
  assert.equal(game.locked, true);
  assert.equal(game.players[0].id, playerId);
  assert.deepEqual((await state(second)).players, []);
  assert.deepEqual((await state(second)).categories, []);
  refreshed.emit('host:updateSettings', { settings: { locked: false } });
  await state(refreshed);
  late.emit('player:join', { playerName: 'Ben' });
  await once(late, 'player:joined');
  assert.equal((await state(refreshed)).players.length, 2);
});

test('one attempt per clue survives refresh, multiple misses, cancel and rearming', { timeout: 5000 }, async t => {
  const { client, host, gameId } = await setup(t);
  const ana = client(), ben = client(), may = client();
  const first = await seat(ana, gameId, 'Ana');
  const second = await seat(ben, gameId, 'Ben');
  const third = await seat(may, gameId, 'May');
  async function win(socket, player) {
    const update = once(host, 'gameState:update');
    socket.emit('player:buzz', {});
    assert.equal((await update)[0].activePlayerId, player.playerId);
  }
  async function ignored(socket) {
    socket.emit('player:buzz', {});
    // The pong confirms the previous packet was processed, even before arbitration finishes.
    socket.emit('sync:ping', {});
    await once(socket, 'sync:pong');
    const game = await state(host);
    assert.deepEqual(game.buzzTimes, {});
    assert.equal(game.activePlayerId, null);
  }
  host.emit('host:startRound', { round: 'JEOPARDY', categories: [{ clues: [{ id: 'a', value: 200 }, { id: 'b', value: 400 }] }] });
  host.emit('host:openClue', { clueId: 'a' });
  host.emit('host:armBuzzers', {});
  assert.equal((await state(host)).buzzersOpen, true);
  assert.equal((await ana.emitWithAck('player:buzz', { playerId: second.playerId })).ok, false);
  await win(ana, first);
  host.emit('host:handleJudgment', { correct: false });
  assert.deepEqual((await state(host)).missedPlayerIds, [first.playerId]);
  const refreshed = client();
  await join(refreshed, gameId, 'player', { playerKey: first.playerKey });
  await ignored(refreshed);
  await win(ben, second);
  host.emit('host:handleJudgment', { correct: false });
  const statuses = async () => (await state(host)).players.map(p => p.buzzerStatus);
  assert.deepEqual(await statuses(), ['LOSER', 'LOSER', 'ARMED']);
  await ignored(refreshed);
  await win(may, third);
  host.emit('host:cancelBuzz', {});
  assert.deepEqual(await statuses(), ['LOSER', 'LOSER', 'ARMED']);
  host.emit('host:armBuzzers', {});
  assert.deepEqual(await statuses(), ['LOSER', 'LOSER', 'ARMED']);
  await ignored(ben);
  await win(may, third);
  host.emit('host:handleJudgment', { correct: true });
  assert.deepEqual((await state(host)).missedPlayerIds, []);
  host.emit('host:openClue', { clueId: 'b' });
  host.emit('host:armBuzzers', {});
  assert.deepEqual(await statuses(), ['ARMED', 'ARMED', 'ARMED']);
  await win(refreshed, first);
  host.emit('host:handleJudgment', { correct: false });
  host.emit('host:removePlayer', { playerId: first.playerId });
  assert.deepEqual((await state(host)).missedPlayerIds, []);
  await win(ben, second);
  host.emit('host:handleJudgment', { correct: false });
  host.emit('host:skipClue', {});
  assert.deepEqual((await state(host)).missedPlayerIds, []);
});

test('only the last host starts the grace period, returning cancels it, and expiry notifies screens', { timeout: 5000 }, async t => {
  const { client, gameId, host, hostKey, io } = await setup(t, { interval: 10, grace: 200 });
  const board = client(), backup = client();
  await join(backup, gameId, 'host', { hostKey });
  await join(board, gameId, 'board');
  await disconnect(io, host);
  assert.equal((await state(backup)).hostAwayUntil, null);
  const away = once(board, 'gameState:update');
  backup.disconnect();
  assert.ok((await away)[0].hostAwayUntil > Date.now());
  const returning = client();
  await join(returning, gameId, 'host', { hostKey });
  await new Promise(resolve => setTimeout(resolve, 250));
  assert.equal((await state(returning)).hostAwayUntil, null);
  const closed = once(board, 'game:closed');
  const leftAt = Date.now();
  await disconnect(io, returning);
  assert.match((await closed)[0].reason, /reconnect/);
  assert.ok(Date.now() - leftAt >= 200);
  assert.equal((await client().emitWithAck('game:join', { gameId, role: 'board' })).ok, false);
});

test('empty finished games expire early and even connected games reach max age', { timeout: 5000 }, async t => {
  const { client, gameId, host, io } = await setup(t, { interval: 10, idle: 50, maxAge: 500, limit: 1 });
  host.emit('host:endGame', {});
  assert.equal((await state(host)).phase, 'GAME_OVER');
  await disconnect(io, host);
  await new Promise(resolve => setTimeout(resolve, 120));
  const next = client();
  const room = await next.emitWithAck('game:create');
  assert.equal(room.ok, true);
  assert.notEqual(room.gameId, gameId);
  assert.match((await once(next, 'game:closed'))[0].reason, /time limit/);
});

const hidden = ['categoryId', 'id', 'isCompleted', 'value'];
const keys = clue => Object.keys(clue).sort();
const text = game => JSON.stringify(game);

for (const [label, settings] of [['a TV room', undefined], ['a phones-only room', { phonesOnly: true }]]) {
  test(`${label} sends boards and phones only the clue on screen`, { timeout: 5000 }, async t => {
    const { client, gameId, host } = await setup(t, undefined, settings);
    const board = client(), phone = client();
    await join(board, gameId, 'board');
    const ana = await seat(phone, gameId, 'Ana');
    const screens = [watch(board), watch(phone)];
    const everyone = () => Promise.all(screens.map(read => read(host)));
    const tv = !settings;

    host.emit('host:startRound', { round: 'JEOPARDY', categories: sampleBoard() });
    for (const game of await everyone()) {
      assert.deepEqual(allClues(game).map(keys), [hidden, hidden, hidden, hidden]);
      assert.doesNotMatch(text(game), /Question|Answer [a-z]|isDailyDouble|\/media\//);
    }
    const all = allClues(await state(host));
    assert.deepEqual(all.map(c => c.question), ['Question a', 'Question b', 'Question c', 'Question d']);
    assert.deepEqual(all.map(c => c.answer), ['Answer a', 'Answer b', 'Answer c', 'Answer d']);
    assert.deepEqual(all.map(c => c.isDailyDouble), [false, true, false, false]);
    assert.deepEqual(all[1].media, ['/media/b.mp3']);

    host.emit('host:openClue', { clueId: 'a' });
    for (const game of await everyone()) {
      const [a, ...rest] = allClues(game);
      assert.equal(a.question, 'Question a');
      assert.deepEqual(a.media, ['/media/a.jpg']);
      assert.deepEqual(rest.map(keys), [hidden, hidden, hidden]);
      assert.doesNotMatch(text(game), /Answer [a-z]|isDailyDouble|Question [bcd]|b\.mp3/);
    }

    host.emit('host:skipClue', {});
    for (const game of await everyone()) {
      assert.deepEqual(allClues(game).map(keys), [hidden, hidden, hidden, hidden]);
      assert.equal(allClues(game)[0].isCompleted, true);
      assert.doesNotMatch(text(game), /Question|isDailyDouble|\/media\/|Answer [bcd]/);
      // Every screen gets the response just played, and no other
      assert.equal(game.lastReveal?.answer, 'Answer a');
    }

    host.emit('host:openClue', { clueId: 'b' });
    host.emit('host:setDailyDoubleConfig', { playerId: ana.playerId, wager: null });
    for (const game of await everyone()) {
      const [, dd] = allClues(game);
      assert.equal(game.phase, 'DAILY_DOUBLE');
      assert.deepEqual(keys(dd), ['categoryId', 'id', 'isCompleted', 'isDailyDouble', 'value']);
      assert.equal(dd.isDailyDouble, true);
      assert.doesNotMatch(text(game), /Question|\/media\/|Answer [a-z]/);
    }

    host.emit('host:setDailyDoubleConfig', { playerId: ana.playerId, wager: 400 });
    for (const game of await everyone()) {
      const [, dd] = allClues(game);
      assert.equal(dd.question, 'Question b');
      assert.deepEqual(dd.media, ['/media/b.mp3']);
      assert.doesNotMatch(text(game), /Answer [a-z]|Question [acd]/);
    }

    host.emit('host:resolveDailyDouble', { correct: true });
    for (const game of await everyone()) {
      assert.deepEqual(allClues(game).map(keys), [hidden, hidden, hidden, hidden]);
      assert.doesNotMatch(text(game), /Question|isDailyDouble|\/media\/|Answer [acd]/);
      assert.equal(game.lastReveal?.answer, 'Answer b');
    }
    assert.equal(allClues(await state(host))[1].answer, 'Answer b');

    // The Final's clue stays hidden until the host puts it on screen
    const final = [{ id: 'f', title: 'Final', clues: [clue('f', { value: 0 })] }];
    host.emit('host:startRound', { round: 'FINAL_JEOPARDY', categories: final });
    for (const game of await everyone()) {
      assert.deepEqual(keys(allClues(game)[0]), hidden);
      assert.equal(game.lastReveal ?? null, null);
    }
    host.emit('host:openClue', { clueId: 'f' });
    for (const game of await everyone()) {
      assert.equal(allClues(game)[0].question, 'Question f');
      assert.doesNotMatch(text(game), /Answer [a-z]/);
    }
  });
}

test('only the player in control can pick a clue, in a phones-only room with the option on', { timeout: 5000 }, async t => {
  const { client, gameId, host } = await setup(t, { random: () => 1 }, { phonesOnly: true, playerPicks: true });
  const ana = client(), ben = client(), board = client();
  const first = await seat(ana, gameId, 'Ana');
  await seat(ben, gameId, 'Ben');
  await join(board, gameId, 'board');
  const screen = watch(board);
  const pick = (socket, clueId, extra) => socket.emitWithAck('player:pickClue', { clueId, ...extra });
  async function refused(socket, clueId, reason, openClue = null, extra) {
    const denied = once(socket, 'game:denied');
    const result = await pick(socket, clueId, extra);
    assert.equal(result.ok, false);
    assert.match(result.reason, reason);
    assert.match((await denied)[0].reason, reason);
    assert.equal((await state(host)).activeClueId, openClue);
  }

  host.emit('host:startRound', { round: 'JEOPARDY', categories: sampleBoard() });
  await refused(ana, 'c', /player in control/);

  host.emit('host:openClue', { clueId: 'a' });
  host.emit('host:armBuzzers', {});
  await winBuzz(host, ana, first.playerId);
  host.emit('host:handleJudgment', { correct: true });
  assert.equal((await state(host)).controlPlayerId, first.playerId);

  await refused(ben, 'c', /player in control/);
  await refused(ben, 'c', /connected player device/, null, { playerId: first.playerId });
  assert.equal((await pick(board, 'c')).ok, false);
  await refused(ana, 'a', /not on the board/);
  await refused(ana, 'missing', /not on the board/);
  assert.equal((await screen(host)).activeClueId, null);

  assert.deepEqual(await pick(ana, 'c'), { ok: true });
  const opened = await state(host);
  assert.deepEqual([opened.phase, opened.activeClueId, opened.buzzersOpen], ['CLUE', 'c', false]);
  assert.deepEqual(opened.players.map(p => p.buzzerStatus), ['LOCKED', 'LOCKED']);
  const seen = await screen(host);
  assert.equal(seen.activeClueId, 'c');
  assert.equal(seen.categories[0].clues[2].question, 'Question c');
  await refused(ana, 'd', /board is showing/, 'c');
  host.emit('host:skipClue', {});

  assert.deepEqual(await pick(ana, 'b'), { ok: true });
  const wagering = await state(host);
  assert.deepEqual([wagering.phase, wagering.activeClueId, wagering.dailyDoublePlayerId], ['DAILY_DOUBLE', 'b', null]);
  host.emit('host:returnToBoard', {});

  const replaced = once(ana, 'player:replaced');
  const reconnected = client();
  await join(reconnected, gameId, 'player', { playerKey: first.playerKey });
  await replaced;
  await refused(ana, 'b', /connected player device/);
  assert.deepEqual(await pick(reconnected, 'b'), { ok: true });
  host.emit('host:returnToBoard', {});

  host.emit('host:openClue', { clueId: 'd' });
  assert.equal((await state(host)).activeClueId, 'd');
  host.emit('host:skipClue', {});

  host.emit('host:updateSettings', { settings: { playerPicks: false } });
  await refused(reconnected, 'b', /host picks/);
  host.emit('host:updateSettings', { settings: { playerPicks: true, phonesOnly: false } });
  await refused(reconnected, 'b', /host picks/);
  host.emit('host:updateSettings', { settings: { phonesOnly: true } });
  assert.deepEqual(await pick(reconnected, 'b'), { ok: true });
  host.emit('host:returnToBoard', {});

  host.emit('host:startRound', { round: 'FINAL_JEOPARDY', categories: [{ id: 'f', clues: [clue('f')] }] });
  await refused(reconnected, 'f', /./);
});

test('phones-only rooms reveal each correct response for a few seconds, and only for the clue just played', { timeout: 8000 }, async t => {
  const revealMs = 600;
  const { client, gameId, host } = await setup(t, { revealMs }, { phonesOnly: true });
  const phone = client();
  const ana = await seat(phone, gameId, 'Ana');
  const read = watch(phone);
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'];
  const categories = [{ id: 'c1', title: 'History', clues: ids.map((id, n) => clue(id, {
    value: 200 * (n + 1),
    isDailyDouble: id === 'd' || id === 'e',
    ...(id === 'g' ? { answer: '' } : {})
  })) }];
  const reveal = async () => (await read(host)).lastReveal;
  const ended = () => nextState(phone, game => game.lastReveal === null);
  host.emit('host:startRound', { round: 'JEOPARDY', categories });
  assert.equal(await reveal(), null);

  // A correct answer: the answer, who got it and what it was worth
  const before = Date.now();
  host.emit('host:openClue', { clueId: 'a' });
  host.emit('host:armBuzzers', {});
  await winBuzz(host, phone, ana.playerId);
  host.emit('host:handleJudgment', { correct: true });
  const { until, ...correct } = await reveal();
  assert.deepEqual(correct, { clueId: 'a', answer: 'Answer a', playerId: ana.playerId, correct: true, amount: 200 });
  assert.ok(until >= before + revealMs);
  const cleared = ended();
  const played = await cleared;
  assert.equal(allClues(played)[0].isCompleted, true);
  assert.equal(allClues(played).filter(c => c.isCompleted).length, 1);

  // Nobody answered: still shown. Opening the next clue ends it at once, and the old timer must not cut the new one short.
  host.emit('host:openClue', { clueId: 'b' });
  host.emit('host:skipClue', {});
  const { until: skippedUntil, ...skipped } = await reveal();
  assert.deepEqual(skipped, { clueId: 'b', answer: 'Answer b', playerId: null, correct: null, amount: 0 });
  await sleep(350);
  host.emit('host:openClue', { clueId: 'c' });
  assert.equal(await reveal(), null);
  host.emit('host:skipClue', {});
  assert.equal((await reveal()).clueId, 'c');
  await sleep(350);
  assert.ok(Date.now() > skippedUntil);
  assert.equal((await reveal()).clueId, 'c');
  await ended();

  // A Daily Double: wrong or right, the wagering player is named with the wager
  for (const [clueId, wager, right] of [['d', 300, false], ['e', 100, true]]) {
    host.emit('host:openClue', { clueId });
    host.emit('host:setDailyDoubleConfig', { playerId: ana.playerId, wager });
    host.emit('host:resolveDailyDouble', { correct: right });
    const { until: _until, ...result } = await reveal();
    assert.deepEqual(result, { clueId, answer: `Answer ${clueId}`, playerId: ana.playerId, correct: right, amount: wager, dailyDouble: true });
  }

  // Undoing an opened clue plays nothing, and a clue with no response has nothing to show
  host.emit('host:openClue', { clueId: 'f' });
  host.emit('host:returnToBoard', {});
  assert.equal(await reveal(), null);
  host.emit('host:openClue', { clueId: 'g' });
  host.emit('host:skipClue', {});
  assert.equal(await reveal(), null);

  // A TV room shows it too, and switching rooms keeps it
  host.emit('host:openClue', { clueId: 'h' });
  host.emit('host:skipClue', {});
  assert.equal((await reveal()).clueId, 'h');
  host.emit('host:updateSettings', { settings: { phonesOnly: false } });
  assert.equal((await reveal()).clueId, 'h');
  host.emit('host:openClue', { clueId: 'i' });
  host.emit('host:skipClue', {});
  assert.equal((await reveal()).answer, 'Answer i');
});

test('the room mode is chosen when the game is created, ignores anything else, switches later and survives a new game', { timeout: 5000 }, async t => {
  const { client, gameId, host } = await setup(t, undefined, { phonesOnly: true, playerPicks: true, locked: true });
  const modes = async socket => {
    const game = await state(socket);
    return [game.phonesOnly, game.playerPicks, game.locked];
  };
  assert.deepEqual(await modes(host), [true, true, false]);

  const junk = client(), bare = client();
  assert.equal((await junk.emitWithAck('game:create', { settings: { phonesOnly: 'yes', playerPicks: 1 } })).ok, true);
  assert.deepEqual(await modes(junk), [false, false, false]);
  assert.equal((await bare.emitWithAck('game:create')).ok, true);
  assert.deepEqual(await modes(bare), [false, false, false]);

  const player = client();
  await seat(player, gameId, 'Ana');
  assert.equal((await player.emitWithAck('host:updateSettings', { settings: { phonesOnly: false } })).ok, false);
  host.emit('host:updateSettings', { settings: { phonesOnly: false, playerPicks: 'no', locked: 'yes' } });
  assert.deepEqual(await modes(host), [false, true, false]);
  host.emit('host:updateSettings', { settings: { phonesOnly: true, playerPicks: false } });
  assert.deepEqual(await modes(host), [true, false, false]);
  host.emit('host:updateSettings', { settings: { playerPicks: true } });

  assert.equal((await host.emitWithAck('host:loadGame', { rounds: { JEOPARDY: sampleBoard() } })).ok, true);
  assert.deepEqual(await modes(host), [true, true, false]);
  host.emit('host:resetGame', { keepPlayers: true });
  assert.deepEqual(await modes(host), [true, true, false]);
  assert.equal((await state(host)).players.length, 1);
});

for (const [label, settings] of [['a TV room', undefined], ['a phones-only room', { phonesOnly: true }]]) {
  test(`${label} keeps Final Jeopardy wagers and responses from boards and other phones until the reveal shows them`, { timeout: 8000 }, async t => {
    const { client, gameId, host } = await setup(t, undefined, settings);
    const board = client(), mayaPhone = client(), theoPhone = client();
    await join(board, gameId, 'board');
    const maya = await seat(mayaPhone, gameId, 'Maya');
    const theo = await seat(theoPhone, gameId, 'Theo');
    const screens = { board: watch(board), maya: watch(mayaPhone), theo: watch(theoPhone) };
    const MAYA = [731, 'maya-secret'], THEO = [357, 'theo-secret'];
    // What a screen is sent for one player: [wager, response, wager locked, response locked]
    const entry = (game, who) => {
      const p = game.players.find(x => x.id === who.playerId);
      return [p.wager, p.finalAnswer, p.finalWagerLocked, p.finalAnswerLocked];
    };
    const nothing = [undefined, undefined, undefined, undefined];
    const heldBack = json => assert.doesNotMatch(json, /secret|"wager"|"finalAnswer"/);

    const final = [{ id: 'fc', title: 'Final', clues: [clue('f', { value: 0 })] }];
    host.emit('host:startRound', { round: 'FINAL_JEOPARDY', categories: final });
    mayaPhone.emit('player:submitWager', { amount: MAYA[0] });

    // One wager is in. Everyone can see that it is locked, and only that player's phone, and the host, can see the amount.
    let [onBoard, onMaya, onTheo, onHost] = [await screens.board(host), await screens.maya(host), await screens.theo(host), await state(host)];
    assert.deepEqual([entry(onBoard, maya), entry(onBoard, theo)], [[undefined, undefined, true, undefined], nothing]);
    assert.deepEqual([entry(onTheo, maya), entry(onTheo, theo)], [[undefined, undefined, true, undefined], nothing]);
    assert.deepEqual(entry(onMaya, maya), [731, undefined, true, undefined]);
    assert.deepEqual(entry(onHost, maya), [731, undefined, undefined, undefined]);
    for (const game of [onBoard, onTheo]) heldBack(text(game));

    theoPhone.emit('player:submitWager', { amount: THEO[0] });
    host.emit('host:openClue', { clueId: 'f' });
    mayaPhone.emit('player:submitFinalAnswer', { answer: MAYA[1] });
    theoPhone.emit('player:submitFinalAnswer', { answer: THEO[1] });

    const locked = true;
    [onBoard, onMaya, onTheo, onHost] = [await screens.board(host), await screens.maya(host), await screens.theo(host), await state(host)];
    assert.equal(onBoard.phase, 'CLUE');
    assert.deepEqual([entry(onBoard, maya), entry(onBoard, theo)], [[undefined, undefined, locked, locked], [undefined, undefined, locked, locked]]);
    assert.deepEqual([entry(onMaya, maya), entry(onMaya, theo)], [[731, 'maya-secret', locked, locked], [undefined, undefined, locked, locked]]);
    assert.deepEqual([entry(onTheo, maya), entry(onTheo, theo)], [[undefined, undefined, locked, locked], [357, 'theo-secret', locked, locked]]);
    assert.deepEqual([onHost.players[0].wager, onHost.players[0].finalAnswer, onHost.players[1].wager, onHost.players[1].finalAnswer], [731, 'maya-secret', 357, 'theo-secret']);
    heldBack(text(onBoard));
    assert.doesNotMatch(text(onMaya), /theo-secret|"wager":357/);
    assert.doesNotMatch(text(onTheo), /maya-secret|"wager":731/);

    // A phone that reloads gets its own entries back, and still nobody else's
    const reloaded = client();
    screens.maya = watch(reloaded);
    await join(reloaded, gameId, 'player', { playerKey: maya.playerKey });
    onMaya = await screens.maya(host);
    assert.deepEqual([entry(onMaya, maya), entry(onMaya, theo)], [[731, 'maya-secret', locked, locked], [undefined, undefined, locked, locked]]);
    assert.doesNotMatch(text(onMaya), /theo-secret/);

    // The reveal starts with nobody on screen: nothing is released yet
    host.emit('host:setFinalRevealPhase', {});
    [onBoard, onMaya, onTheo] = [await screens.board(host), await screens.maya(host), await screens.theo(host)];
    assert.equal(onBoard.phase, 'FINAL_REVEAL');
    assert.equal(onBoard.activePlayerId, null);
    heldBack(text(onBoard));
    assert.deepEqual([entry(onMaya, maya), entry(onMaya, theo)], [[731, 'maya-secret', locked, locked], [undefined, undefined, locked, locked]]);
    assert.deepEqual(entry(onTheo, maya), [undefined, undefined, locked, locked]);

    // Maya comes on screen: hers is released to everyone, Theo's is not
    host.emit('host:revealPlayerFinal', { playerId: maya.playerId });
    [onBoard, onMaya, onTheo] = [await screens.board(host), await screens.maya(host), await screens.theo(host)];
    assert.deepEqual([entry(onBoard, maya), entry(onBoard, theo)], [[731, 'maya-secret', locked, locked], [undefined, undefined, locked, locked]]);
    assert.deepEqual(entry(onTheo, maya), [731, 'maya-secret', locked, locked]);
    assert.deepEqual(entry(onTheo, theo), [357, 'theo-secret', locked, locked]);
    assert.doesNotMatch(text(onBoard) + text(onMaya), /theo-secret/);

    // Judged, she stays released while Theo's is still held back
    host.emit('host:handleJudgment', { correct: true });
    onBoard = await screens.board(host);
    assert.deepEqual(entry(onBoard, maya), [731, 'maya-secret', locked, locked]);
    assert.equal(onBoard.players.find(p => p.id === maya.playerId).isFinalAnswerJudged, true);
    assert.deepEqual(entry(onBoard, theo), [undefined, undefined, locked, locked]);

    host.emit('host:revealPlayerFinal', { playerId: theo.playerId });
    [onBoard, onMaya] = [await screens.board(host), await screens.maya(host)];
    assert.deepEqual([entry(onBoard, maya), entry(onBoard, theo)], [[731, 'maya-secret', locked, locked], [357, 'theo-secret', locked, locked]]);
    assert.deepEqual(entry(onMaya, theo), [357, 'theo-secret', locked, locked]);
  });
}

test('each round starts with the show’s first picker: a random player, then the lowest score, a tie going to the player listed first', { timeout: 5000 }, async t => {
  const asked = [];
  const draws = [2, 0];
  const { client, gameId, host } = await setup(t, { random: n => { asked.push(n); return draws.shift() ?? 0; } });
  const board = client();
  await join(board, gameId, 'board');
  const screen = watch(board);
  const start = async round => {
    host.emit('host:startRound', { round, categories: sampleBoard() });
    return (await state(host)).controlPlayerId;
  };
  const setScores = async scores => {
    const { players } = await state(host);
    players.forEach((p, i) => host.emit('host:updateScore', { playerId: p.id, delta: scores[i] - p.score }));
    assert.deepEqual((await state(host)).players.map(p => p.score), scores);
  };

  // Nobody to pick yet: the host opens the first clue
  assert.equal(await start('JEOPARDY'), null);
  assert.equal(await start('DOUBLE_JEOPARDY'), null);
  assert.deepEqual(asked, []);

  const [ana, ben, cy] = [await seat(client(), gameId, 'Ana'), await seat(client(), gameId, 'Ben'), await seat(client(), gameId, 'Cy')];

  // Jeopardy!: a random player, drawn from everyone listed. Boards and phones are sent who it is.
  assert.equal(await start('JEOPARDY'), cy.playerId);
  assert.equal((await screen(host)).controlPlayerId, cy.playerId);
  assert.equal(await start('JEOPARDY'), ana.playerId);
  assert.deepEqual(asked, [3, 3]);

  // Double Jeopardy!: the lowest score, with no draw
  await setScores([600, 200, 400]);
  assert.equal(await start('DOUBLE_JEOPARDY'), ben.playerId);
  assert.equal((await screen(host)).controlPlayerId, ben.playerId);
  await setScores([-200, 100, 500]);
  assert.equal(await start('DOUBLE_JEOPARDY'), ana.playerId);
  // A tie goes to the player listed first among those tied, wherever they are on the list, and to the first of everyone at $0
  await setScores([600, 100, 100]);
  assert.equal(await start('DOUBLE_JEOPARDY'), ben.playerId);
  await setScores([0, 0, 0]);
  assert.equal(await start('DOUBLE_JEOPARDY'), ana.playerId);
  assert.deepEqual(asked, [3, 3]);

  // Final Jeopardy! has no pick, and the first picker leaving the game leaves nobody in control
  assert.equal(await start('FINAL_JEOPARDY'), null);
  assert.equal(await start('DOUBLE_JEOPARDY'), ana.playerId);
  host.emit('host:removePlayer', { playerId: ana.playerId });
  assert.equal((await state(host)).controlPlayerId, null);
});

test('loading a game starts its first round with that round’s first picker', { timeout: 5000 }, async t => {
  const asked = [];
  const { client, gameId, host } = await setup(t, { random: n => { asked.push(n); return 1; } });
  const rounds = { JEOPARDY: sampleBoard(), DOUBLE_JEOPARDY: sampleBoard(), FINAL_JEOPARDY: sampleBoard() };
  const load = async loaded => {
    assert.equal((await host.emitWithAck('host:loadGame', { game: { title: 'Library' }, rounds: loaded })).ok, true);
    return (await state(host)).controlPlayerId;
  };

  assert.equal(await load(rounds), null);
  assert.deepEqual(asked, []);

  const ana = await seat(client(), gameId, 'Ana');
  const ben = await seat(client(), gameId, 'Ben');
  // Jeopardy!: a random player. A game that opens with Double Jeopardy! starts everyone level at $0: the player listed first.
  assert.equal(await load(rounds), ben.playerId);
  assert.deepEqual(asked, [2]);
  assert.equal(await load({ DOUBLE_JEOPARDY: sampleBoard() }), ana.playerId);
  assert.equal(await load({ FINAL_JEOPARDY: sampleBoard() }), null);
  assert.deepEqual(asked, [2]);
});

test('with player picks on, the player who starts a round in control picks its first clue, and the host can still open any clue', { timeout: 5000 }, async t => {
  const { client, gameId, host } = await setup(t, { random: () => 1 }, { phonesOnly: true, playerPicks: true });
  const anaPhone = client(), benPhone = client();
  const ana = await seat(anaPhone, gameId, 'Ana');
  const ben = await seat(benPhone, gameId, 'Ben');
  const pick = (socket, clueId) => socket.emitWithAck('player:pickClue', { clueId });
  const open = async () => (await state(host)).activeClueId;

  host.emit('host:startRound', { round: 'JEOPARDY', categories: sampleBoard() });
  assert.equal((await state(host)).controlPlayerId, ben.playerId);
  assert.equal((await pick(anaPhone, 'a')).ok, false);
  assert.equal(await open(), null);
  assert.deepEqual(await pick(benPhone, 'a'), { ok: true });
  assert.equal(await open(), 'a');
  host.emit('host:skipClue', {});

  host.emit('host:openClue', { clueId: 'c' });
  assert.equal(await open(), 'c');
  host.emit('host:skipClue', {});

  // Double Jeopardy!: the lowest score picks first
  host.emit('host:updateScore', { playerId: ben.playerId, delta: 400 });
  host.emit('host:startRound', { round: 'DOUBLE_JEOPARDY', categories: sampleBoard() });
  assert.equal((await state(host)).controlPlayerId, ana.playerId);
  assert.equal((await pick(benPhone, 'a')).ok, false);
  assert.equal(await open(), null);
  assert.deepEqual(await pick(anaPhone, 'a'), { ok: true });
  assert.equal(await open(), 'a');
});

test('an approved AI game loads and plays through to Final Jeopardy', { timeout: 5000 }, async t => {
  const { newDraft, buildGame } = await import('../../client/src/utils/aiGame.ts');
  const draft = newDraft();
  draft.rows.forEach(row => {
    row.name = `Category ${row.id}`;
    row.clues = Array.from({ length: row.id === 'final' ? 1 : 5 }, (_, i) => ({ clue: `Clue ${row.id} ${i}`, answer: `Response ${row.id} ${i}`, source: null, status: 'approved', reason: null }));
  });
  const { rounds } = buildGame(draft);

  const { client, gameId, host } = await setup(t);
  const phone = client();
  const { playerId } = await seat(phone, gameId, 'Ana');
  const screen = watch(phone);
  const loaded = await host.emitWithAck('host:loadGame', { gameId, game: { id: 'custom_1', title: 'AI game' }, rounds });
  assert.deepEqual([loaded.ok, loaded.round], [true, 'JEOPARDY']);
  // Six categories: no Double Jeopardy!, so the host goes straight to Final
  assert.deepEqual((await state(host)).loadedGame.rounds, { JEOPARDY: 6, DOUBLE_JEOPARDY: 0, FINAL_JEOPARDY: 1 });

  host.emit('host:updateScore', { playerId, delta: 1000 });
  host.emit('host:startRound', { round: 'FINAL_JEOPARDY' });
  phone.emit('player:submitWager', { amount: 600 });
  await screen(host);
  const [final] = allClues(await state(host));
  assert.equal(final.answer, 'Response final 0');
  host.emit('host:openClue', { clueId: final.id });
  assert.equal(allClues(await screen(host))[0].question, 'Clue final 0');
  phone.emit('player:submitFinalAnswer', { answer: 'Response final 0' });
  await screen(host);
  host.emit('host:setFinalRevealPhase', {});
  host.emit('host:revealPlayerFinal', { playerId });
  host.emit('host:handleJudgment', { correct: true });
  const [ana] = (await state(host)).players;
  assert.deepEqual([ana.score, ana.finalAnswerCorrect], [1600, true]);
});

test('drawn names reach every screen, apart from the game state, and only as drawings', { timeout: 5000 }, async t => {
  const { client, gameId, host, hostKey } = await setup(t);
  const [phone, board] = [client(), client()];
  await join(board, gameId, 'board');
  await join(phone, gameId, 'player');
  const drawn = () => once(board, 'game:signature').then(([sent]) => sent);

  let next = drawn();
  phone.emit('player:join', { playerName: 'Ana', signature: '10,20 30,40;5,5' });
  const [{ playerId, playerKey }] = await once(phone, 'player:joined');
  assert.deepEqual(await next, { playerId, ink: '10,20 30,40;5,5' });
  assert.ok(!JSON.stringify(await state(host)).includes('10,20 30,40'), 'buzzes would carry every drawing');

  // Someone who opens a screen later gets it too
  const late = client();
  const all = once(late, 'game:signatures');
  await join(late, gameId, 'host', { hostKey });
  assert.deepEqual((await all)[0], { [playerId]: '10,20 30,40;5,5' });

  // Anything but points is dropped; the next good drawing is the next one sent
  next = drawn();
  for (const signature of ['<svg onload=alert(1)>', '1,2 x', '1,2;', { a: 1 }, null, '1,1 '.repeat(2000)]) phone.emit('player:sign', { signature });
  phone.emit('player:sign', { signature: '1,2 3,4' });
  assert.deepEqual(await next, { playerId, ink: '1,2 3,4' });

  next = drawn();
  phone.emit('host:clearSignature', { playerId }); // Not a host, so refused
  host.emit('host:clearSignature', { playerId });
  assert.deepEqual(await next, { playerId, ink: '' });

  // A reconnecting player keeps their seat, and a bad drawing never stops anyone joining
  assert.ok(playerKey);
  const other = client();
  await join(other, gameId, 'player');
  other.emit('player:join', { playerName: 'Bo', signature: 'nonsense' });
  assert.ok((await once(other, 'player:joined'))[0].playerId);
});

test('a new game waits in the lobby until the host starts it, and the host sees the TV connect', { timeout: 5000 }, async t => {
  const { client, gameId, host } = await setup(t, undefined, { phonesOnly: true, playerPicks: true });
  const rounds = { JEOPARDY: [{ id: 'c', title: 'C', clues: [{ id: 'k', value: 200, question: 'Q', answer: 'A' }] }] };
  assert.equal((await host.emitWithAck('host:loadGame', { gameId, game: { title: 'T' }, rounds, lobby: true })).ok, true);
  assert.deepEqual([(await state(host)).lobby, (await state(host)).boardConnected], [true, false]);

  const board = client();
  let next = nextState(host, g => g.boardConnected);
  await join(board, gameId, 'board');
  await next;
  const phone = client();
  const { playerId } = await seat(phone, gameId, 'Ana');
  assert.equal((await phone.emitWithAck('player:pickClue', { clueId: 'k' })).ok, false);

  phone.emit('host:startGame', {}); // Not a host, so refused
  assert.equal((await state(host)).lobby, true);
  host.emit('host:startGame', {});
  const started = await state(host);
  assert.deepEqual([started.lobby, started.controlPlayerId], [false, playerId], 'someone who joined in the lobby picks first');

  next = nextState(host, g => !g.boardConnected);
  board.disconnect();
  await next;
  // The next game in the same room starts straight away
  await host.emitWithAck('host:loadGame', { gameId, game: { title: 'T' }, rounds });
  assert.equal((await state(host)).lobby, false);
});

test('a wrong answer keeps the response secret while others can buzz, and shows it when nobody is left', { timeout: 5000 }, async t => {
  const { client, gameId, host } = await setup(t);
  const [one, two, tv] = [client(), client(), client()];
  const ana = await seat(one, gameId, 'Ana');
  const ben = await seat(two, gameId, 'Ben');
  await join(tv, gameId, 'board');
  host.emit('host:addPlayer', { playerName: 'Never joined' }); // Cannot buzz, so must not hold the clue open
  host.emit('host:startRound', { round: 'JEOPARDY', categories: [{ id: 'c', title: 'C', clues: [clue('a')] }] });
  host.emit('host:openClue', { clueId: 'a' });
  host.emit('host:armBuzzers', {});
  await winBuzz(host, one, ana.playerId);
  let next = nextState(tv, g => g.missedPlayerIds.length === 1);
  host.emit('host:handleJudgment', { correct: false });
  const open = await next;
  assert.deepEqual([open.phase, open.buzzersOpen, open.lastReveal], ['CLUE', true, null]);
  assert.doesNotMatch(text(open), /Answer a/);

  await winBuzz(host, two, ben.playerId);
  next = nextState(tv, g => g.lastReveal);
  host.emit('host:handleJudgment', { correct: false });
  const done = await next;
  assert.deepEqual([done.phase, done.lastReveal.answer, done.lastReveal.playerId], ['BOARD', 'Answer a', null]);
  assert.equal(allClues(done)[0].isCompleted, true);
  assert.ok(done.players.filter(p => p.name !== 'Never joined').every(p => p.score < 0));
});

test('the Final response is shown once the last player is judged', { timeout: 5000 }, async t => {
  const { client, gameId, host } = await setup(t);
  const [one, two, tv] = [client(), client(), client()];
  const ana = await seat(one, gameId, 'Ana');
  const ben = await seat(two, gameId, 'Ben');
  await join(tv, gameId, 'board');
  host.emit('host:startRound', { round: 'FINAL_JEOPARDY', categories: [{ id: 'f', title: 'Final', clues: [clue('f')] }] });
  host.emit('host:openClue', { clueId: 'f' });
  host.emit('host:setFinalRevealPhase', {});
  const judge = async (playerId, correct) => {
    const judged = nextState(tv, g => g.players.find(p => p.id === playerId).isFinalAnswerJudged);
    host.emit('host:revealPlayerFinal', { playerId });
    host.emit('host:handleJudgment', { correct });
    return judged;
  };
  const first = await judge(ana.playerId, true);
  assert.equal(first.finalResponse, null);
  assert.doesNotMatch(text(first), /Answer f/);
  assert.equal((await judge(ben.playerId, false)).finalResponse, 'Answer f');
});

// A room with a clue open and one phone per name. `delay` is each phone's one-way network delay in ms.
async function race(t, phones) {
  const { client, gameId, host } = await setup(t);
  const seats = {};
  for (const name of Object.keys(phones)) {
    const socket = client();
    seats[name] = { socket, ...(await seat(socket, gameId, name)) };
  }
  host.emit('host:startRound', { round: 'JEOPARDY', categories: [{ id: 'c', title: 'C', clues: [clue('a'), clue('b')] }] });
  host.emit('host:openClue', { clueId: 'a' });
  await state(host);
  const open = async event => {
    const opened = nextState(host, g => g.buzzersOpen);
    host.emit(event, { correct: false });
    return (await opened).armTimestamp;
  };
  // What a phone does: gets the state late, says its buzzer is green, then sends its own reaction time, late again
  const press = async (name, opening, reactionMs, { silent } = {}) => {
    const { socket } = seats[name], delay = phones[name];
    if (!silent) setTimeout(() => socket.emit('player:buzzerGreen', { opening }), 2 * delay);
    await sleep(2 * delay + reactionMs);
    socket.emit('player:buzz', { opening, reactionMs });
  };
  const won = () => nextState(host, g => g.activePlayerId);
  const nameOf = g => g.players.find(p => p.id === g.activePlayerId).name;
  return { host, seats, open, press, won, nameOf };
}

test('the quickest reaction wins however slow that phone’s connection is, and everyone who buzzed gets a time', { timeout: 5000 }, async t => {
  const { seats, open, press, won, nameOf, host } = await race(t, { Near: 5, Far: 120 });
  const opening = await open('host:armBuzzers');
  const result = won();
  press('Near', opening, 300);
  press('Far', opening, 260); // Arrives about 190 ms after Near's
  const game = await result;
  assert.equal(nameOf(game), 'Far');
  assert.deepEqual(game.buzzTimes, { [seats.Near.playerId]: 300, [seats.Far.playerId]: 260 });

  // Cancelled: a new race, with no times left over
  const again = await open('host:cancelBuzz');
  assert.notEqual(again, opening);
  assert.deepEqual((await state(host)).buzzTimes, {});
});

test('the winner is picked at once when nobody else can beat them, and a sleeping phone holds it up only briefly', { timeout: 5000 }, async t => {
  const { seats, open, press, won, nameOf } = await race(t, { Ana: 0, Ben: 0 });
  let opening = await open('host:armBuzzers');
  seats.Ben.socket.emit('player:buzzerGreen', { opening });
  let result = won();
  await press('Ana', opening, 200);
  let from = Date.now();
  await result;
  assert.ok(Date.now() - from < 150, 'Ben’s phone is quick, so the wait is short');

  opening = await open('host:cancelBuzz'); // Ben's phone never reports in
  result = won();
  await press('Ana', opening, 200);
  from = Date.now();
  assert.equal(nameOf(await result), 'Ana');
  const waited = Date.now() - from;
  assert.ok(waited > 300 && waited < 600, `waited ${waited}`);
});

test('a press from an earlier race never counts in the next one, and a double tap on Open buzzers changes nothing', { timeout: 5000 }, async t => {
  const { host, seats, open, press, won } = await race(t, { Ana: 0, Ben: 0 });
  const first = await open('host:armBuzzers');
  host.emit('host:armBuzzers', {});
  assert.equal((await state(host)).armTimestamp, first);
  const result = won();
  await press('Ana', first, 50);
  await result;
  const second = await open('host:handleJudgment'); // Ana was wrong
  seats.Ben.socket.emit('player:buzz', { opening: first, reactionMs: 90 });
  await sleep(450);
  const game = await state(host);
  assert.equal(game.activePlayerId, null);
  assert.equal(game.buzzersOpen, true);
  assert.equal(game.players.find(p => p.name === 'Ben').lockedOutUntil, 0);
  const next = won();
  await press('Ben', second, 100);
  assert.equal((await next).activePlayerId, seats.Ben.playerId);
});

test('pressing before the phone’s buzzer is green locks out that player only, then lets them back in', { timeout: 5000 }, async t => {
  const { host, seats, open, won } = await race(t, { Ana: 0, Ben: 0 });
  host.emit('host:updateSettings', { settings: { earlyBuzzPenaltyDuration: 300 } });
  const opening = await open('host:armBuzzers');
  const locked = nextState(host, g => g.players.some(p => p.buzzerStatus === 'LOCKED'));
  seats.Ana.socket.emit('player:buzz', { early: true });
  assert.deepEqual((await locked).players.map(p => p.buzzerStatus), ['LOCKED', 'ARMED']);
  seats.Ana.socket.emit('player:buzz', { opening, reactionMs: 1 });
  assert.equal((await state(host)).activePlayerId, null);
  await nextState(host, g => g.players.every(p => p.buzzerStatus === 'ARMED'));
  const result = won();
  seats.Ana.socket.emit('player:buzz', { opening, reactionMs: 320 });
  assert.equal((await result).activePlayerId, seats.Ana.playerId);
});

test('a made-up time cannot be far from what the server saw', { timeout: 5000 }, async t => {
  const { seats, open, won } = await race(t, { Ana: 0 });
  const opening = await open('host:armBuzzers');
  await sleep(1400);
  const result = won();
  seats.Ana.socket.emit('player:buzz', { opening, reactionMs: 1 });
  assert.ok((await result).buzzTimes[seats.Ana.playerId] >= 390);
});
