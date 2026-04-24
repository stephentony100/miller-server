import type { Board, GameState, MoveRecord, Player, GamePhase } from './types';

export const CONNECTIONS: Record<number, number[]> = {
  1: [2],
  2: [1, 3, 4],
  3: [2],
  4: [2, 5, 6, 7],
  5: [4, 6, 8],
  6: [4, 5, 7, 8],
  7: [4, 6, 8],
  8: [5, 6, 7, 10],
  9: [10],
  10: [8, 9, 11],
  11: [10],
};

const CLAY_GOAL = [9, 10, 11] as const;
const FOREST_GOAL = [1, 2, 3] as const;

export function createInitialBoard(): Board {
  return {
    1: 'clay', 2: 'clay', 3: 'clay',
    4: null, 5: null, 6: null, 7: null, 8: null,
    9: 'forest', 10: 'forest', 11: 'forest',
  };
}

export function createInitialState(creatorSide: Player): GameState {
  return {
    config: { mode: 'online', humanSide: creatorSide },
    board: createInitialBoard(),
    currentTurn: 'clay',
    selectedNode: null,
    validMoves: [],
    phase: 'playing',
    winner: null,
    moveCount: 0,
    moveHistory: [],
    isAIThinking: false,
  };
}

export function getValidMoves(board: Board, nodeId: number): number[] {
  const occupant = board[nodeId];
  if (!occupant) return [];
  const neighbours = CONNECTIONS[nodeId] ?? [];
  return neighbours.filter((n) => board[n] === null);
}

export function checkWin(board: Board, player: Player): boolean {
  const goal = player === 'clay' ? CLAY_GOAL : FOREST_GOAL;
  return goal.every((node) => board[node] === player);
}

export function isBlocked(board: Board, player: Player): boolean {
  for (const [nodeStr, occupant] of Object.entries(board)) {
    if (occupant !== player) continue;
    if (getValidMoves(board, Number(nodeStr)).length > 0) return false;
  }
  return true;
}

function evaluateState(state: GameState): Pick<GameState, 'phase' | 'winner'> {
  if (checkWin(state.board, 'clay')) return { phase: 'won', winner: 'clay' };
  if (checkWin(state.board, 'forest')) return { phase: 'won', winner: 'forest' };
  const other: Player = state.currentTurn === 'clay' ? 'forest' : 'clay';
  const currentBlocked = isBlocked(state.board, state.currentTurn);
  const otherBlocked = isBlocked(state.board, other);
  if (currentBlocked && otherBlocked) return { phase: 'draw', winner: null };
  if (currentBlocked) return { phase: 'lost', winner: other };
  return { phase: 'playing', winner: null };
}

export function validateMove(
  state: GameState,
  from: number,
  to: number,
): string | null {
  if (state.phase !== 'playing') return 'Game is not in progress';
  const piece = state.board[from];
  if (!piece) return `No piece at node ${from}`;
  if (piece !== state.currentTurn) return 'Not your turn';
  const valid = getValidMoves(state.board, from);
  if (!valid.includes(to)) return `Illegal move ${from} → ${to}`;
  return null;
}

export function applyMove(state: GameState, from: number, to: number): GameState {
  const piece = state.board[from]!;
  const nextBoard: Board = { ...state.board, [from]: null, [to]: piece };
  const nextTurn: Player = state.currentTurn === 'clay' ? 'forest' : 'clay';
  const nextMoveCount = state.moveCount + 1;

  const record: MoveRecord = {
    moveNumber: nextMoveCount,
    player: state.currentTurn,
    from,
    to,
    boardSnapshot: { ...nextBoard },
  };

  const partial: GameState = {
    ...state,
    board: nextBoard,
    currentTurn: nextTurn,
    selectedNode: null,
    validMoves: [],
    moveCount: nextMoveCount,
    moveHistory: [...state.moveHistory, record],
    isAIThinking: false,
  };

  const { phase, winner } = evaluateState(partial);
  return { ...partial, phase, winner };
}
