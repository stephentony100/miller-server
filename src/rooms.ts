import crypto from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import type { Player, Room, PlayerInfo, GameState } from './types';
import { createInitialState } from './game';

const rooms = new Map<string, Room>();

// Unambiguous uppercase alphanumeric alphabet
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function generateCode(): string {
  let code: string;
  do {
    const bytes = crypto.randomBytes(6);
    code = Array.from(bytes)
      .map((b) => ALPHABET[b % ALPHABET.length])
      .join('')
      .slice(0, 6);
  } while (rooms.has(code));
  return code;
}

export function createRoom(socketId: string, side: Player): Room {
  const code = generateCode();
  const token = uuidv4();

  const creator: PlayerInfo = {
    side,
    reconnectionToken: token,
    socketId,
    connected: true,
  };

  const room: Room = {
    code,
    status: 'waiting',
    creator,
    joiner: null,
    spectators: [],
    gameState: createInitialState(side),
    disconnectTimer: null,
    createdAt: Date.now(),
  };

  rooms.set(code, room);
  return room;
}

export function getRoom(code: string): Room | undefined {
  return rooms.get(code);
}

export function joinRoom(
  code: string,
  socketId: string,
): { room: Room; token: string } | { error: string } {
  const room = rooms.get(code);
  if (!room) return { error: 'not_found' };
  if (room.status === 'abandoned') return { error: 'not_found' };
  if (room.joiner !== null) return { error: 'full' };
  if (room.creator?.socketId === socketId) return { error: 'self_join' };

  const joinerSide: Player = room.creator!.side === 'clay' ? 'forest' : 'clay';
  const token = uuidv4();

  room.joiner = {
    side: joinerSide,
    reconnectionToken: token,
    socketId,
    connected: true,
  };
  room.status = 'playing';

  rooms.set(code, room);
  return { room, token };
}

export function addSpectator(code: string, socketId: string): Room | null {
  const room = rooms.get(code);
  if (!room) return null;
  if (!room.spectators.includes(socketId)) {
    room.spectators.push(socketId);
  }
  return room;
}

export function removeSpectator(code: string, socketId: string): Room | null {
  const room = rooms.get(code);
  if (!room) return null;
  room.spectators = room.spectators.filter((id) => id !== socketId);
  return room;
}

export function handleDisconnect(
  socketId: string,
): { room: Room; disconnectedSide: Player } | null {
  for (const room of rooms.values()) {
    if (room.creator?.socketId === socketId) {
      room.creator.connected = false;
      room.creator.socketId = null;
      if (room.status === 'playing') room.status = 'paused';
      return { room, disconnectedSide: room.creator.side };
    }
    if (room.joiner?.socketId === socketId) {
      room.joiner.connected = false;
      room.joiner.socketId = null;
      if (room.status === 'playing') room.status = 'paused';
      return { room, disconnectedSide: room.joiner.side };
    }
  }
  return null;
}

export function reconnectPlayer(
  token: string,
  code: string,
  newSocketId: string,
): { room: Room; side: Player } | null {
  const room = rooms.get(code);
  if (!room) return null;

  const slot =
    room.creator?.reconnectionToken === token
      ? room.creator
      : room.joiner?.reconnectionToken === token
        ? room.joiner
        : null;

  if (!slot) return null;

  slot.socketId = newSocketId;
  slot.connected = true;

  if (room.disconnectTimer) {
    clearTimeout(room.disconnectTimer);
    room.disconnectTimer = null;
  }

  if (
    (room.creator?.connected ?? false) &&
    (room.joiner?.connected ?? false)
  ) {
    room.status = 'playing';
  }

  return { room, side: slot.side };
}

export function updateGameState(code: string, state: GameState): void {
  const room = rooms.get(code);
  if (room) {
    room.gameState = state;
    if (state.phase !== 'playing') room.status = 'finished';
  }
}

export function setDisconnectTimer(
  code: string,
  timer: ReturnType<typeof setTimeout>,
): void {
  const room = rooms.get(code);
  if (room) room.disconnectTimer = timer;
}

export function clearDisconnectTimer(code: string): void {
  const room = rooms.get(code);
  if (room?.disconnectTimer) {
    clearTimeout(room.disconnectTimer);
    room.disconnectTimer = null;
  }
}

export function getConnectedSocketIds(room: Room): string[] {
  const ids: string[] = [];
  if (room.creator?.socketId) ids.push(room.creator.socketId);
  if (room.joiner?.socketId) ids.push(room.joiner.socketId);
  return ids;
}

export function getSideForSocket(room: Room, socketId: string): Player | null {
  if (room.creator?.socketId === socketId) return room.creator.side;
  if (room.joiner?.socketId === socketId) return room.joiner.side;
  return null;
}

export function isSpectator(room: Room, socketId: string): boolean {
  return room.spectators.includes(socketId);
}

export function abandonRoom(code: string): void {
  const room = rooms.get(code);
  if (!room) return;
  if (room.disconnectTimer) clearTimeout(room.disconnectTimer);
  room.status = 'abandoned';
  // Clean up from memory after 5 minutes
  setTimeout(() => rooms.delete(code), 5 * 60 * 1000);
}

// Prune rooms that have been waiting > 30 minutes with no joiner
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms.entries()) {
    if (
      room.status === 'waiting' &&
      now - room.createdAt > 30 * 60 * 1000
    ) {
      rooms.delete(code);
    }
  }
}, 5 * 60 * 1000);
