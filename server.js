const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const Database = require('better-sqlite3');
const { v4: uuidv4 } = require('uuid');
const path = require('path');
const cors = require('cors');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'domino-telefon-secret-2024';

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ─── DATABASE ─────────────────────────────────────────────────────────────────
const db = new Database('domino.db');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    username TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    created_at INTEGER DEFAULT (strftime('%s','now'))
  );

  CREATE TABLE IF NOT EXISTS friends (
    user_id TEXT NOT NULL,
    friend_id TEXT NOT NULL,
    status TEXT DEFAULT 'pending',
    created_at INTEGER DEFAULT (strftime('%s','now')),
    PRIMARY KEY (user_id, friend_id)
  );

  CREATE TABLE IF NOT EXISTS stats (
    user_id TEXT PRIMARY KEY,
    games_played INTEGER DEFAULT 0,
    games_won INTEGER DEFAULT 0,
    telefon_won INTEGER DEFAULT 0,
    total_points INTEGER DEFAULT 0,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS game_history (
    id TEXT PRIMARY KEY,
    mode TEXT NOT NULL,
    winner_ids TEXT NOT NULL,
    loser_ids TEXT NOT NULL,
    score_data TEXT,
    played_at INTEGER DEFAULT (strftime('%s','now'))
  );
`);

// ─── AUTH ROUTES ──────────────────────────────────────────────────────────────
app.post('/api/register', async (req, res) => {
  const { email, username, password } = req.body;
  if (!email || !username || !password)
    return res.status(400).json({ error: 'Bütün sahələr tələb olunur' });
  if (password.length < 6)
    return res.status(400).json({ error: 'Şifrə ən az 6 simvol olmalıdır' });

  const hashed = bcrypt.hashSync(password, 10);
  const id = uuidv4();

  try {
    db.prepare('INSERT INTO users (id, email, username, password) VALUES (?, ?, ?, ?)').run(id, email.toLowerCase(), username, hashed);
    db.prepare('INSERT INTO stats (user_id) VALUES (?)').run(id);
    const token = jwt.sign({ id, username }, JWT_SECRET, { expiresIn: '30d' });
    res.json({ token, user: { id, username, email } });
  } catch (e) {
    if (e.message.includes('UNIQUE')) {
      if (e.message.includes('email')) return res.status(400).json({ error: 'Bu e-poçt artıq qeydiyyatdan keçib' });
      return res.status(400).json({ error: 'Bu istifadəçi adı artıq mövcuddur' });
    }
    res.status(500).json({ error: 'Server xətası' });
  }
});

app.post('/api/login', (req, res) => {
  const { email, password } = req.body;
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email?.toLowerCase());
  if (!user || !bcrypt.compareSync(password, user.password))
    return res.status(401).json({ error: 'E-poçt və ya şifrə yanlışdır' });
  const token = jwt.sign({ id: user.id, username: user.username }, JWT_SECRET, { expiresIn: '30d' });
  res.json({ token, user: { id: user.id, username: user.username, email: user.email } });
});

app.get('/api/user/search', authMiddleware, (req, res) => {
  const q = req.query.q;
  if (!q) return res.json([]);
  const users = db.prepare(
    `SELECT id, username FROM users WHERE username LIKE ? AND id != ? LIMIT 10`
  ).all(`%${q}%`, req.userId);
  res.json(users);
});

app.get('/api/friends', authMiddleware, (req, res) => {
  const friends = db.prepare(`
    SELECT u.id, u.username,
      (SELECT status FROM friends WHERE user_id = ? AND friend_id = u.id) as my_status,
      (SELECT status FROM friends WHERE user_id = u.id AND friend_id = ?) as their_status
    FROM users u
    WHERE u.id IN (
      SELECT friend_id FROM friends WHERE user_id = ?
      UNION SELECT user_id FROM friends WHERE friend_id = ?
    ) AND u.id != ?
  `).all(req.userId, req.userId, req.userId, req.userId, req.userId);
  res.json(friends);
});

app.post('/api/friends/add', authMiddleware, (req, res) => {
  const { friendId } = req.body;
  if (friendId === req.userId) return res.status(400).json({ error: 'Özünüzü dost olaraq əlavə edə bilməzsiniz' });
  try {
    db.prepare('INSERT OR IGNORE INTO friends (user_id, friend_id, status) VALUES (?, ?, ?)').run(req.userId, friendId, 'pending');
    // Check if they already sent request — auto accept
    const reverse = db.prepare('SELECT * FROM friends WHERE user_id = ? AND friend_id = ?').get(friendId, req.userId);
    if (reverse) {
      db.prepare('UPDATE friends SET status = ? WHERE user_id = ? AND friend_id = ?').run('accepted', req.userId, friendId);
      db.prepare('UPDATE friends SET status = ? WHERE user_id = ? AND friend_id = ?').run('accepted', friendId, req.userId);
    }
    res.json({ ok: true });
  } catch { res.status(500).json({ error: 'Xəta baş verdi' }); }
});

app.post('/api/friends/accept', authMiddleware, (req, res) => {
  const { friendId } = req.body;
  db.prepare('UPDATE friends SET status = ? WHERE user_id = ? AND friend_id = ?').run('accepted', friendId, req.userId);
  db.prepare('INSERT OR IGNORE INTO friends (user_id, friend_id, status) VALUES (?, ?, ?)').run(req.userId, friendId, 'accepted');
  res.json({ ok: true });
});

app.get('/api/stats/:userId', (req, res) => {
  const stats = db.prepare(`
    SELECT s.*, u.username FROM stats s JOIN users u ON u.id = s.user_id WHERE s.user_id = ?
  `).get(req.params.userId);
  res.json(stats || {});
});

function authMiddleware(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Token tələb olunur' });
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.userId = decoded.id;
    req.username = decoded.username;
    next();
  } catch { res.status(401).json({ error: 'Etibarsız token' }); }
}

// ─── DOMINO ENGINE ─────────────────────────────────────────────────────────────
function makeDeck() {
  const tiles = [];
  for (let i = 0; i <= 6; i++)
    for (let j = i; j <= 6; j++)
      tiles.push({ a: i, b: j });
  return tiles;
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function canPlay(tile, end) {
  return end === null || tile.a === end || tile.b === end;
}

function placeTile(gameState, tile, side) {
  const { board } = gameState;
  if (board.length === 0) {
    board.push({ a: tile.a, b: tile.b });
    gameState.leftEnd = tile.a;
    gameState.rightEnd = tile.b;
    return true;
  }
  if (side === 'left') {
    if (tile.b === gameState.leftEnd) {
      board.unshift({ a: tile.a, b: tile.b });
      gameState.leftEnd = tile.a;
    } else if (tile.a === gameState.leftEnd) {
      board.unshift({ a: tile.b, b: tile.a });
      gameState.leftEnd = tile.b;
    } else return false;
    return true;
  }
  if (side === 'right') {
    if (tile.a === gameState.rightEnd) {
      board.push({ a: tile.a, b: tile.b });
      gameState.rightEnd = tile.b;
    } else if (tile.b === gameState.rightEnd) {
      board.push({ a: tile.b, b: tile.a });
      gameState.rightEnd = tile.a;
    } else return false;
    return true;
  }
  return false;
}

function handSum(hand) {
  return hand.reduce((s, t) => s + t.a + t.b, 0);
}

// ─── GAME ROOMS ────────────────────────────────────────────────────────────────
const rooms = new Map();       // roomId -> gameRoom
const userSocket = new Map();  // userId -> socketId
const socketUser = new Map();  // socketId -> { userId, username }

function createRoom(mode, hostId, hostName, options = {}) {
  const roomId = uuidv4().slice(0, 8).toUpperCase();
  const maxPlayers = mode === '2v2' ? 4 : mode === '1v1' ? 2 : mode === 'tournament' ? 4 : 2;

  const room = {
    id: roomId,
    mode,        // '1v1', '2v2', 'bot', 'tournament'
    status: 'waiting',  // waiting, playing, finished
    host: hostId,
    players: [{ id: hostId, name: hostName, team: 0 }],
    maxPlayers,
    teams: mode === '2v2' ? { 0: [], 1: [] } : null,
    // Telefon score tracking
    telefon: {
      target: options.telefonTarget || 5,    // wins needed
      pointTarget: options.pointTarget || 150, // points for point mode
      mode: options.scoreMode || 'wins',       // 'wins' or 'points'
      team0Wins: 0,
      team1Wins: 0,
      team0Points: 0,
      team1Points: 0,
      roundHistory: []
    },
    currentGame: null,
    invites: new Set(),
    createdAt: Date.now()
  };

  rooms.set(roomId, room);
  return room;
}

function initGameState(room) {
  const deck = shuffle(makeDeck());
  const playerIds = room.players.map(p => p.id);
  const hands = {};
  const perPlayer = room.mode === '2v2' ? 7 : 7;

  playerIds.forEach((id, i) => {
    hands[id] = deck.splice(0, perPlayer);
  });

  // Find who has double-6 or highest double to start
  let startPlayer = playerIds[0];
  let highest = -1;
  playerIds.forEach(id => {
    hands[id].forEach(t => {
      if (t.a === t.b && t.a > highest) {
        highest = t.a;
        startPlayer = id;
      }
    });
  });

  const game = {
    board: [],
    leftEnd: null,
    rightEnd: null,
    hands,
    stock: deck,
    currentPlayer: startPlayer,
    playerOrder: playerIds,
    passCount: 0,
    moves: 0,
    startedAt: Date.now()
  };

  return game;
}

function nextPlayer(game, currentId) {
  const idx = game.playerOrder.indexOf(currentId);
  return game.playerOrder[(idx + 1) % game.playerOrder.length];
}

function getTeam(room, playerId) {
  if (!room.teams) return null;
  for (const [team, members] of Object.entries(room.teams)) {
    if (members.includes(playerId)) return parseInt(team);
  }
  return null;
}

function checkGameEnd(room, game) {
  // Someone emptied hand
  for (const [pid, hand] of Object.entries(game.hands)) {
    if (hand.length === 0) {
      return { ended: true, winnerId: pid, reason: 'empty_hand' };
    }
  }

  // All players passed (blocked)
  const totalPlayers = room.players.length;
  if (game.passCount >= totalPlayers) {
    // Lowest pip sum wins
    let minSum = Infinity, winnerId = null;
    for (const [pid, hand] of Object.entries(game.hands)) {
      const s = handSum(hand);
      if (s < minSum) { minSum = s; winnerId = pid; }
    }
    return { ended: true, winnerId, reason: 'blocked' };
  }

  return { ended: false };
}

function calcRoundPoints(room, game, winnerId) {
  // All other players' remaining pips go to winner (or winner's team)
  let total = 0;
  for (const [pid, hand] of Object.entries(game.hands)) {
    if (pid !== winnerId) total += handSum(hand);
  }
  return total;
}

function updateTelefon(room, winnerId, points) {
  const tel = room.telefon;
  const winTeam = getTeam(room, winnerId);

  if (room.mode === '2v2') {
    if (winTeam === 0) {
      tel.team0Wins++;
      tel.team0Points += points;
    } else {
      tel.team1Wins++;
      tel.team1Points += points;
    }
  } else {
    // 1v1: use player index as team
    const idx = room.players.findIndex(p => p.id === winnerId);
    if (idx === 0) {
      tel.team0Wins++;
      tel.team0Points += points;
    } else {
      tel.team1Wins++;
      tel.team1Points += points;
    }
  }

  tel.roundHistory.push({ winnerId, points, ts: Date.now() });

  // Check if telefon (match) is won
  let matchWinner = null;
  if (tel.mode === 'wins') {
    if (tel.team0Wins >= tel.target) matchWinner = 0;
    else if (tel.team1Wins >= tel.target) matchWinner = 1;
  } else if (tel.mode === 'points') {
    if (tel.team0Points >= tel.pointTarget) matchWinner = 0;
    else if (tel.team1Points >= tel.pointTarget) matchWinner = 1;
  } else {
    // Both: first to reach wins target OR point target
    if (tel.team0Wins >= tel.target || tel.team0Points >= tel.pointTarget) matchWinner = 0;
    else if (tel.team1Wins >= tel.target || tel.team1Points >= tel.pointTarget) matchWinner = 1;
  }

  return matchWinner;
}

// ─── BOT LOGIC ─────────────────────────────────────────────────────────────────
const BOT_ID = 'BOT_PLAYER';
const BOT_NAME = '🤖 Bot';

function botMove(room) {
  const game = room.currentGame;
  if (!game || game.currentPlayer !== BOT_ID) return;

  const hand = game.hands[BOT_ID];
  let played = false;

  for (const tile of hand) {
    let side = null;
    if (game.board.length === 0) side = 'right';
    else if (canPlay(tile, game.rightEnd)) side = 'right';
    else if (canPlay(tile, game.leftEnd)) side = 'left';

    if (side) {
      placeTile(game, tile, side);
      hand.splice(hand.indexOf(tile), 1);
      played = true;
      game.passCount = 0;
      game.moves++;

      const result = checkGameEnd(room, game);
      if (result.ended) {
        endRound(room, result.winnerId, result.reason);
        return;
      }

      game.currentPlayer = nextPlayer(game, BOT_ID);
      broadcastGameState(room);
      return;
    }
  }

  if (!played) {
    if (game.stock.length > 0) {
      hand.push(game.stock.splice(0, 1)[0]);
      broadcastGameState(room);
      setTimeout(() => botMove(room), 800);
    } else {
      game.passCount++;
      game.currentPlayer = nextPlayer(game, BOT_ID);
      const result = checkGameEnd(room, game);
      if (result.ended) { endRound(room, result.winnerId, result.reason); return; }
      broadcastGameState(room);
    }
  }
}

function broadcastGameState(room) {
  const game = room.currentGame;
  if (!game) return;

  room.players.forEach(p => {
    const sid = userSocket.get(p.id);
    if (!sid) return;
    io.to(sid).emit('game_state', {
      board: game.board,
      leftEnd: game.leftEnd,
      rightEnd: game.rightEnd,
      myHand: game.hands[p.id] || [],
      handCounts: Object.fromEntries(
        Object.entries(game.hands).map(([id, h]) => [id, h.length])
      ),
      currentPlayer: game.currentPlayer,
      stockCount: game.stock.length,
      telefon: room.telefon,
      players: room.players
    });
  });

  // Trigger bot after short delay
  if (game.currentPlayer === BOT_ID) {
    setTimeout(() => botMove(room), 1200);
  }
}

function endRound(room, winnerId, reason) {
  const game = room.currentGame;
  const points = calcRoundPoints(room, game, winnerId);
  const matchWinner = updateTelefon(room, winnerId, points);

  const winnerName = room.players.find(p => p.id === winnerId)?.name || 'Bot';

  io.to(room.id).emit('round_end', {
    winnerId,
    winnerName,
    reason,
    points,
    telefon: room.telefon,
    matchWinner: matchWinner !== null ? matchWinner : null,
    handSummary: Object.fromEntries(
      Object.entries(game.hands).map(([id, h]) => [id, handSum(h)])
    )
  });

  room.currentGame = null;

  if (matchWinner !== null) {
    // Match (telefon) over
    const winnerTeamPlayers = room.players.filter(p => getTeam(room, p.id) === matchWinner || 
      (room.mode !== '2v2' && room.players.indexOf(p) === matchWinner));

    winnerTeamPlayers.forEach(p => {
      const s = db.prepare('SELECT * FROM stats WHERE user_id = ?').get(p.id);
      if (s) {
        db.prepare('UPDATE stats SET games_won = games_won+1, telefon_won = telefon_won+1 WHERE user_id = ?').run(p.id);
      }
    });

    room.players.forEach(p => {
      if (p.id !== BOT_ID) {
        db.prepare('UPDATE stats SET games_played = games_played+1 WHERE user_id = ?').run(p.id);
      }
    });

    io.to(room.id).emit('match_over', {
      matchWinner,
      telefon: room.telefon,
      players: room.players
    });

    // Reset for rematch
    room.status = 'waiting';
  } else {
    // Start next round after delay
    setTimeout(() => {
      if (room.players.length >= 2) {
        startRound(room);
      }
    }, 3000);
  }
}

function startRound(room) {
  room.currentGame = initGameState(room);
  room.status = 'playing';
  broadcastGameState(room);
  io.to(room.id).emit('round_start', { players: room.players });

  // If bot starts
  if (room.currentGame.currentPlayer === BOT_ID) {
    setTimeout(() => botMove(room), 1500);
  }
}

// ─── SOCKET.IO ────────────────────────────────────────────────────────────────
io.on('connection', (socket) => {
  // Auth
  socket.on('auth', (token) => {
    try {
      const decoded = jwt.verify(token, JWT_SECRET);
      socketUser.set(socket.id, { userId: decoded.id, username: decoded.username });
      userSocket.set(decoded.id, socket.id);
      socket.emit('auth_ok', { userId: decoded.id, username: decoded.username });

      // Notify friends online
      const friends = db.prepare(`
        SELECT friend_id FROM friends WHERE user_id = ? AND status = 'accepted'
        UNION SELECT user_id FROM friends WHERE friend_id = ? AND status = 'accepted'
      `).all(decoded.id, decoded.id);
      friends.forEach(f => {
        const fSid = userSocket.get(f.friend_id || f.user_id);
        if (fSid) io.to(fSid).emit('friend_online', { userId: decoded.id, username: decoded.username });
      });
    } catch {
      socket.emit('auth_error', 'Etibarsız token');
    }
  });

  // Create room
  socket.on('create_room', ({ mode, telefonTarget, pointTarget, scoreMode }) => {
    const user = socketUser.get(socket.id);
    if (!user) return;

    const room = createRoom(mode, user.userId, user.username, { telefonTarget, pointTarget, scoreMode });
    socket.join(room.id);

    if (mode === '2v2') {
      room.teams[0].push(user.userId);
    }

    if (mode === 'bot') {
      room.players.push({ id: BOT_ID, name: BOT_NAME, team: 1 });
      if (room.teams) room.teams[1].push(BOT_ID);
    }

    socket.emit('room_created', { roomId: room.id, room: sanitizeRoom(room, user.userId) });
  });

  // Join room
  socket.on('join_room', ({ roomId }) => {
    const user = socketUser.get(socket.id);
    if (!user) return;
    const room = rooms.get(roomId);
    if (!room) { socket.emit('error', 'Otaq tapılmadı'); return; }
    if (room.status !== 'waiting') { socket.emit('error', 'Oyun artıq başlayıb'); return; }
    if (room.players.find(p => p.id === user.userId)) {
      socket.join(roomId);
      socket.emit('room_joined', { room: sanitizeRoom(room, user.userId) });
      return;
    }
    if (room.players.length >= room.maxPlayers) { socket.emit('error', 'Otaq doludur'); return; }

    const team = room.mode === '2v2' ? (room.players.filter(p => p.id !== BOT_ID).length % 2) : 0;
    room.players.push({ id: user.userId, name: user.username, team });
    if (room.teams) room.teams[team].push(user.userId);

    socket.join(roomId);
    io.to(roomId).emit('player_joined', { players: room.players, room: sanitizeRoom(room, user.userId) });

    // Auto-start if full
    if (room.players.length === room.maxPlayers) {
      setTimeout(() => startRound(room), 1500);
    }
  });

  // Send invite to friend
  socket.on('invite_friend', ({ friendId, roomId }) => {
    const user = socketUser.get(socket.id);
    if (!user) return;
    const friendSid = userSocket.get(friendId);
    if (friendSid) {
      io.to(friendSid).emit('game_invite', {
        fromId: user.userId,
        fromName: user.username,
        roomId
      });
    }
  });

  // Player move
  socket.on('play_tile', ({ tile, side }) => {
    const user = socketUser.get(socket.id);
    if (!user) return;

    // Find player's room
    const room = [...rooms.values()].find(r => r.players.find(p => p.id === user.userId) && r.status === 'playing');
    if (!room || !room.currentGame) return;

    const game = room.currentGame;
    if (game.currentPlayer !== user.userId) { socket.emit('error', 'Sizin növbə deyil'); return; }

    const hand = game.hands[user.userId];
    const tileIdx = hand.findIndex(t => t.a === tile.a && t.b === tile.b);
    if (tileIdx === -1) { socket.emit('error', 'Bu daş sizdə yoxdur'); return; }

    const ok = placeTile(game, hand[tileIdx], side);
    if (!ok) { socket.emit('error', 'Bu hərəkət mümkün deyil'); return; }

    hand.splice(tileIdx, 1);
    game.passCount = 0;
    game.moves++;

    const result = checkGameEnd(room, game);
    if (result.ended) { endRound(room, result.winnerId, result.reason); return; }

    game.currentPlayer = nextPlayer(game, user.userId);
    broadcastGameState(room);
  });

  // Draw tile
  socket.on('draw_tile', () => {
    const user = socketUser.get(socket.id);
    if (!user) return;
    const room = [...rooms.values()].find(r => r.players.find(p => p.id === user.userId) && r.status === 'playing');
    if (!room || !room.currentGame) return;
    const game = room.currentGame;
    if (game.currentPlayer !== user.userId) return;
    if (game.stock.length === 0) { socket.emit('error', 'Yığımda daş yoxdur'); return; }

    game.hands[user.userId].push(game.stock.splice(0, 1)[0]);
    broadcastGameState(room);
  });

  // Pass
  socket.on('pass_turn', () => {
    const user = socketUser.get(socket.id);
    if (!user) return;
    const room = [...rooms.values()].find(r => r.players.find(p => p.id === user.userId) && r.status === 'playing');
    if (!room || !room.currentGame) return;
    const game = room.currentGame;
    if (game.currentPlayer !== user.userId) return;

    game.passCount++;
    game.currentPlayer = nextPlayer(game, user.userId);
    const result = checkGameEnd(room, game);
    if (result.ended) { endRound(room, result.winnerId, result.reason); return; }
    broadcastGameState(room);
  });

  // Rematch
  socket.on('rematch', ({ roomId }) => {
    const room = rooms.get(roomId);
    if (!room) return;
    room.telefon.team0Wins = 0;
    room.telefon.team1Wins = 0;
    room.telefon.team0Points = 0;
    room.telefon.team1Points = 0;
    room.telefon.roundHistory = [];
    startRound(room);
  });

  // Chat
  socket.on('chat', ({ roomId, message }) => {
    const user = socketUser.get(socket.id);
    if (!user || !message.trim()) return;
    io.to(roomId).emit('chat_message', {
      from: user.username,
      message: message.trim().slice(0, 200),
      ts: Date.now()
    });
  });

  // Get rooms list
  socket.on('get_rooms', () => {
    const list = [...rooms.values()]
      .filter(r => r.status === 'waiting' && r.players.length < r.maxPlayers)
      .map(r => ({ id: r.id, mode: r.mode, players: r.players.length, max: r.maxPlayers, host: r.players[0]?.name }));
    socket.emit('rooms_list', list);
  });

  socket.on('disconnect', () => {
    const user = socketUser.get(socket.id);
    if (user) {
      userSocket.delete(user.userId);
      socketUser.delete(socket.id);

      // Notify room
      const room = [...rooms.values()].find(r => r.players.find(p => p.id === user.userId));
      if (room) {
        io.to(room.id).emit('player_disconnected', { userId: user.userId, username: user.username });
      }
    }
  });
});

function sanitizeRoom(room, forUserId) {
  return {
    id: room.id,
    mode: room.mode,
    status: room.status,
    players: room.players,
    maxPlayers: room.maxPlayers,
    telefon: room.telefon,
    teams: room.teams
  };
}

server.listen(PORT, () => {
  console.log(`🎲 Domino server işləyir: http://localhost:${PORT}`);
});
