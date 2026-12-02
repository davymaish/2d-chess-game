import { formatSAN } from "@2d-chess/chess-core";
import type { MoveRecord } from "@2d-chess/chess-core";
import type { GameSession } from "./session.js";

export interface NotatedMove {
  readonly index: number;
  readonly move: MoveRecord;
  readonly san: string;
  readonly label: string;
}

/** Format only the active timeline as numbered SAN, using the position before each move. */
export function formatMoveHistory(session: GameSession): readonly NotatedMove[] {
  return session.snapshots.slice(1, session.cursor + 1).map((snapshot, index) => {
    const previous = session.snapshots[index]!;
    const move = snapshot.move;
    if (!move) throw new TypeError("Cannot format a session snapshot without a move record.");
    const color = previous.position.activeColor;
    const san = formatSAN(previous.position, move);
    const moveNumber = previous.position.fullmoveNumber;
    const prefix = color === "white" ? `${moveNumber}.` : `${moveNumber}...`;
    return { index, move, san, label: `${prefix} ${san}` };
  });
}
