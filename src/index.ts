import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import {
  createRoom,
  getRoom,
  joinRoom,
  addSpectator,
  removeSpectator,
  handleDisconnect,
  reconnectPlayer,
  updateGameState,
  setDisconnectTimer,
  clearDisconnectTimer,
  getConnectedSocketIds,
  getSideForSocket,
  isSpectator,
  abandonRoom,
} from './rooms';
import { validateMove, applyMove } from './game';
import type { Player } from './types';

const app = express();
const httpServer = createServer(app);

const corsOrigin = process.env.CORS_ORIGIN ?? 'http://localhost:5173';

app.use(cors({ origin: corsOrigin }));
app.use(express.json());

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

const io = new Server(httpServer, {
  cors: { origin: corsOrigin, methods: ['GET', 'POST'] },
});

const RECONNECT_TIMEOUT_MS = 60_000;

io.on('connection', (socket) => {
  console.log(`[connect] ${socket.id}`);

  // ── room:create ────────────────────────────────────────────────────────────
  socket.on('room:create', ({ side }: { side: Player }) => {
    const room = createRoom(socket.id, side);
    socket.join(room.code);
    socket.emit('room:created', {
      code: room.code,
      reconnectionToken: room.creator!.reconnectionToken,
      side,
    });
    console.log(`[room:create] code=${room.code} side=${side}`);
  });

  // ── room:join ──────────────────────────────────────────────────────────────
  socket.on('room:join', ({ code }: { code: string }) => {
    const result = joinRoom(code, socket.id);

    if ('error' in result) {
      if (result.error === 'full') {
        socket.emit('room:full');
      } else {
        socket.emit('room:notfound');
      }
      return;
    }

    const { room, token } = result;
    socket.join(code);

    // Tell the joiner their assignment
    socket.emit('room:joined', {
      side: room.joiner!.side,
      reconnectionToken: token,
      code,
    });

    // Tell the creator their opponent arrived
    io.to(code).emit('opponent:connected');

    // Send full game state to start the game
    io.to(code).emit('game:start', { state: room.gameState });
    console.log(`[room:join] code=${code} joiner side=${room.joiner!.side}`);
  });

  // ── room:spectate ──────────────────────────────────────────────────────────
  socket.on('room:spectate', ({ code }: { code: string }) => {
    const room = addSpectator(code, socket.id);
    if (!room) {
      socket.emit('room:notfound');
      return;
    }
    socket.join(code);
    socket.emit('game:state', { state: room.gameState });
    io.to(code).emit('spectator:count', { count: room.spectators.length });
    console.log(`[room:spectate] code=${code} spectators=${room.spectators.length}`);
  });

  // ── move ───────────────────────────────────────────────────────────────────
  socket.on('move', ({ from, to }: { from: number; to: number }) => {
    // Find which room this socket belongs to
    const roomCode = getRoomCodeForSocket(socket.id);
    if (!roomCode) return;

    const room = getRoom(roomCode);
    if (!room || room.status !== 'playing') {
      socket.emit('move:rejected', { reason: 'Game is not active' });
      return;
    }

    // Spectators cannot move
    if (isSpectator(room, socket.id)) {
      socket.emit('move:rejected', { reason: 'Spectators cannot move' });
      return;
    }

    const playerSide = getSideForSocket(room, socket.id);
    if (!playerSide) {
      socket.emit('move:rejected', { reason: 'Not a player in this room' });
      return;
    }

    const error = validateMove(room.gameState, from, to);
    if (error) {
      socket.emit('move:rejected', { reason: error });
      return;
    }

    if (room.gameState.currentTurn !== playerSide) {
      socket.emit('move:rejected', { reason: 'Not your turn' });
      return;
    }

    const nextState = applyMove(room.gameState, from, to);
    updateGameState(roomCode, nextState);

    io.to(roomCode).emit('game:state', { state: nextState });
    console.log(`[move] code=${roomCode} from=${from} to=${to} by=${playerSide}`);
  });

  // ── reconnect ──────────────────────────────────────────────────────────────
  socket.on(
    'reconnect',
    ({ token, roomCode }: { token: string; roomCode: string }) => {
      const result = reconnectPlayer(token, roomCode, socket.id);
      if (!result) {
        socket.emit('room:notfound');
        return;
      }

      const { room, side } = result;
      socket.join(roomCode);

      // Send the full current state to the reconnecting player
      socket.emit('room:joined', {
        side,
        reconnectionToken: token,
        code: roomCode,
      });
      socket.emit('game:state', { state: room.gameState });

      // Tell the other player their opponent is back
      socket.to(roomCode).emit('opponent:reconnected');
      console.log(`[reconnect] code=${roomCode} side=${side}`);
    },
  );

  // ── rematch:request ────────────────────────────────────────────────────────
  socket.on('rematch:request', () => {
    const roomCode = getRoomCodeForSocket(socket.id);
    if (!roomCode) return;
    socket.to(roomCode).emit('rematch:requested');
  });

  // ── rematch:accept ─────────────────────────────────────────────────────────
  socket.on('rematch:accept', () => {
    const roomCode = getRoomCodeForSocket(socket.id);
    if (!roomCode) return;
    const room = getRoom(roomCode);
    if (!room || !room.creator || !room.joiner) return;

    // Swap sides for rematch
    const tmp = room.creator.side;
    room.creator.side = room.joiner.side;
    room.joiner.side = tmp;

    const creatorSide = room.creator.side;
    const newState = {
      ...require('./game').createInitialState(creatorSide),
      config: { mode: 'online' as const, humanSide: creatorSide },
    };
    updateGameState(roomCode, newState);
    room.status = 'playing';

    // Each player gets their own new side — client must update mySide
    if (room.creator.socketId) {
      io.to(room.creator.socketId).emit('rematch:started', { state: newState, mySide: room.creator.side });
    }
    if (room.joiner.socketId) {
      io.to(room.joiner.socketId).emit('rematch:started', { state: newState, mySide: room.joiner.side });
    }
    for (const sid of room.spectators) {
      io.to(sid).emit('rematch:started', { state: newState, mySide: null });
    }
    console.log(`[rematch:accept] code=${roomCode}`);
  });

  // ── room:cancel ────────────────────────────────────────────────────────────
  socket.on('room:cancel', () => {
    const roomCode = getRoomCodeForSocket(socket.id);
    if (!roomCode) return;
    abandonRoom(roomCode);
    socket.leave(roomCode);
    console.log(`[room:cancel] code=${roomCode}`);
  });

  // ── disconnect ─────────────────────────────────────────────────────────────
  socket.on('disconnect', () => {
    console.log(`[disconnect] ${socket.id}`);

    const result = handleDisconnect(socket.id);
    if (!result) {
      // Maybe a spectator
      for (const code of socket.rooms) {
        if (code !== socket.id) {
          const room = getRoom(code);
          if (room) {
            removeSpectator(code, socket.id);
            io.to(code).emit('spectator:count', { count: room.spectators.length });
          }
        }
      }
      return;
    }

    const { room } = result;
    const roomCode = room.code;

    // Notify remaining player
    io.to(roomCode).emit('opponent:disconnected', {
      timeRemaining: RECONNECT_TIMEOUT_MS / 1000,
    });

    // Start countdown
    let remaining = RECONNECT_TIMEOUT_MS / 1000;
    const tick = setInterval(() => {
      remaining -= 1;
      io.to(roomCode).emit('opponent:disconnected', { timeRemaining: remaining });
      if (remaining <= 0) clearInterval(tick);
    }, 1000);

    const timer = setTimeout(() => {
      clearInterval(tick);
      const currentRoom = getRoom(roomCode);
      if (!currentRoom || currentRoom.status !== 'paused') return;

      // Award win to the remaining connected player
      const winner: Player = result.disconnectedSide === 'clay' ? 'forest' : 'clay';
      const finalState = {
        ...currentRoom.gameState,
        phase: 'won' as const,
        winner,
      };
      updateGameState(roomCode, finalState);
      io.to(roomCode).emit('opponent:timeout');
      io.to(roomCode).emit('game:state', { state: finalState });
      abandonRoom(roomCode);
      console.log(`[timeout] code=${roomCode} winner=${winner}`);
    }, RECONNECT_TIMEOUT_MS);

    setDisconnectTimer(roomCode, timer);
  });
});

// Helper: find which room a socket is in (excluding its own socket room)
function getRoomCodeForSocket(socketId: string): string | null {
  const socket = io.sockets.sockets.get(socketId);
  if (!socket) return null;
  for (const room of socket.rooms) {
    if (room !== socketId && getRoom(room)) return room;
  }
  return null;
}

const PORT = Number(process.env.PORT ?? 3001);
httpServer.listen(PORT, () => {
  console.log(`Miller server running on port ${PORT}`);
});
