import type { MoveIntent, Position } from "@2d-chess/chess-core";
import { legalIntentsFrom } from "./game.js";
import { getSessionPosition } from "./session.js";
import type { GameSession } from "./session.js";

export function randomLegalMove(position: Position, random: () => number = Math.random): MoveIntent | null {
  const candidates = position.pieces
    .filter((piece) => piece.piece.color === position.activeColor)
    .flatMap((piece) => legalIntentsFrom(position, piece.square));
  if (candidates.length === 0) return null;
  const sample = random();
  if (!Number.isFinite(sample) || sample < 0 || sample >= 1) return null;
  return candidates[Math.floor(sample * candidates.length)] ?? null;
}

export function isCurrentComputerResponse(
  expectedSession: GameSession,
  currentSession: GameSession,
  enabled: boolean,
  gameOver: boolean,
  clockFlagged: boolean,
): boolean {
  return enabled
    && !gameOver
    && !clockFlagged
    && currentSession === expectedSession
    && currentSession.replayIndex === null
    && getSessionPosition(currentSession).activeColor === "black";
}

export function scheduleComputerResponse(
  schedule: (callback: () => void, delayMilliseconds: number) => number,
  cancel: (timer: number) => void,
  callback: () => void,
  delayMilliseconds = 350,
): () => void {
  let active = true;
  const timer = schedule(() => {
    if (!active) return;
    active = false;
    callback();
  }, delayMilliseconds);
  return () => {
    if (!active) return;
    active = false;
    cancel(timer);
  };
}
