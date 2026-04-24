export type Player = 'clay' | 'forest';
export type GamePhase = 'playing' | 'won' | 'lost' | 'draw';

export type RoomStatus =
  | 'waiting'
  | 'playing'
  | 'paused'
  | 'finished'
  | 'abandoned';

export type Board = Record<number, Player | null>;

export interface MoveRecord {
  moveNumber: number;
  player: Player;
  from: number;
  to: number;
  boardSnapshot: Board;
}

export interface GameConfig {
  mode: 'online';
  humanSide: Player;
}

export interface GameState {
  config: GameConfig;
  board: Board;
  currentTurn: Player;
  selectedNode: number | null;
  validMoves: number[];
  phase: GamePhase;
  winner: Player | null;
  moveCount: number;
  moveHistory: MoveRecord[];
  isAIThinking: boolean;
}

export interface PlayerInfo {
  side: Player;
  reconnectionToken: string;
  socketId: string | null;
  connected: boolean;
}

export interface Room {
  code: string;
  status: RoomStatus;
  creator: PlayerInfo | null;
  joiner: PlayerInfo | null;
  spectators: string[];
  gameState: GameState;
  disconnectTimer: ReturnType<typeof setTimeout> | null;
  createdAt: number;
}
