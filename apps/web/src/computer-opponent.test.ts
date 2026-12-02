import { describe, expect, it, vi } from "vitest";
import { parseFEN } from "@2d-chess/chess-core";
import { legalIntentsFrom } from "./game.js";
import {
  isCurrentComputerResponse,
  randomLegalMove,
  scheduleComputerResponse,
} from "./computer-opponent.js";
import {
  createGameSession,
  openReplay,
  playSessionMove,
  redoSession,
  undoSession,
} from "./session.js";

const blackToMove = parseFEN("4k3/8/8/8/8/8/8/R3K3 b - - 0 1");
const checkmate = parseFEN("7k/6Q1/6K1/8/8/8/8/8 b - - 0 1");

describe("local computer opponent", () => {
  it("chooses deterministic legal moves using an injectable random source", () => {
    const position = blackToMove;
    const legalMoves = position.pieces
      .filter((piece) => piece.piece.color === position.activeColor)
      .flatMap((piece) => legalIntentsFrom(position, piece.square));
    expect(legalMoves.length).toBeGreaterThan(0);
    expect(randomLegalMove(position, () => 0)).toEqual(legalMoves[0]);
    expect(randomLegalMove(position, () => 0.999999)).toEqual(legalMoves.at(-1));
    expect(randomLegalMove(position, () => 1)).toBeNull();
    expect(randomLegalMove(position, () => Number.NaN)).toBeNull();
  });

  it("returns no move for a terminal position", () => {
    expect(randomLegalMove(checkmate, () => 0)).toBeNull();
  });

  it("invalidates pending responses after session replacement, replay entry, game end, or timeout", () => {
    const expected = createGameSession(blackToMove);
    expect(isCurrentComputerResponse(expected, expected, true, false, false)).toBe(true);
    expect(isCurrentComputerResponse(expected, expected, false, false, false)).toBe(false);
    expect(isCurrentComputerResponse(expected, expected, true, true, false)).toBe(false);
    expect(isCurrentComputerResponse(expected, expected, true, false, true)).toBe(false);

    const resetOrReplaced = createGameSession(blackToMove);
    expect(isCurrentComputerResponse(expected, resetOrReplaced, true, false, false)).toBe(false);
    expect(isCurrentComputerResponse(expected, openReplay(expected), true, false, false)).toBe(false);

    const firstMove = randomLegalMove(blackToMove, () => 0)!;
    const changed = playSessionMove(expected, firstMove);
    expect(changed.kind).toBe("accepted");
    if (changed.kind === "accepted") {
      expect(isCurrentComputerResponse(expected, changed.session, true, false, false)).toBe(false);
      const undone = undoSession(changed.session);
      expect(isCurrentComputerResponse(expected, undone, true, false, false)).toBe(false);
      expect(isCurrentComputerResponse(expected, redoSession(undone), true, false, false)).toBe(false);
    }
  });

  it("does not invoke a canceled response even if its queued callback runs", () => {
    let queued: (() => void) | undefined;
    const schedule = vi.fn((callback: () => void, _delay: number) => {
      queued = callback;
      return 17;
    });
    const cancel = vi.fn();
    const respond = vi.fn();
    const cancelResponse = scheduleComputerResponse(schedule, cancel, respond);

    expect(schedule).toHaveBeenCalledWith(expect.any(Function), 350);
    cancelResponse();
    queued?.();
    expect(cancel).toHaveBeenCalledWith(17);
    expect(respond).not.toHaveBeenCalled();
  });
});
