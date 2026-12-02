import { describe, expect, it } from "vitest";
import { parseFEN, parsePGN, parseSquare } from "@2d-chess/chess-core";
import { createGameSession, playSessionMove, undoSession } from "./session.js";
import { formatMoveHistory } from "./move-history.js";
import { serializeSessionPGN } from "./pgn-session.js";

function play(
  session: ReturnType<typeof createGameSession>,
  from: string,
  to: string,
  promotion?: "queen" | "rook" | "bishop" | "knight",
) {
  const intent = {
    from: parseSquare(from)!,
    to: parseSquare(to)!,
    ...(promotion ? { promotion } : {}),
  };
  const result = playSessionMove(session, intent);
  if (result.kind !== "accepted") throw new Error(`Expected accepted move; got ${result.reason}`);
  return result.session;
}

describe("numbered SAN move history", () => {
  it("numbers ordinary moves and matches exported PGN movetext", () => {
    const session = play(play(createGameSession(), "e2", "e4"), "e7", "e5");
    const history = formatMoveHistory(session);

    expect(history.map(({ label }) => label)).toEqual(["1. e4", "1... e5"]);
    expect(parsePGN(serializeSessionPGN(session)).moves).toEqual(history.map(({ label }) => label));
  });

  it("formats captures, check, and checkmate from the preceding timeline positions", () => {
    let session = createGameSession();
    for (const [from, to] of [
      ["e2", "e4"], ["e7", "e5"], ["d1", "h5"], ["b8", "c6"],
      ["f1", "c4"], ["g8", "f6"], ["h5", "f7"],
    ] as const) session = play(session, from, to);

    expect(formatMoveHistory(session).map(({ san }) => san)).toEqual([
      "e4", "e5", "Qh5", "Nc6", "Bc4", "Nf6", "Qxf7#",
    ]);
  });

  it("formats castling, en-passant captures, promotion checks, and disambiguation", () => {
    const castling = play(
      createGameSession(parseFEN("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1")),
      "e1", "g1",
    );
    expect(formatMoveHistory(castling).map(({ san }) => san)).toEqual(["O-O"]);

    const enPassant = play(
      createGameSession(parseFEN("4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1")),
      "e5", "d6",
    );
    expect(formatMoveHistory(enPassant).map(({ san }) => san)).toEqual(["exd6"]);

    const promotion = play(
      createGameSession(parseFEN("4k3/6P1/8/8/8/8/8/4K3 w - - 0 1")),
      "g7", "g8", "queen",
    );
    expect(formatMoveHistory(promotion).map(({ san }) => san)).toEqual(["g8=Q+"]);

    const ambiguous = play(
      createGameSession(parseFEN("4k3/8/8/8/8/2N1N3/8/4K3 w - - 0 1")),
      "c3", "d5",
    );
    expect(formatMoveHistory(ambiguous).map(({ san }) => san)).toEqual(["Ncd5"]);
  });

  it("uses the FEN move number and side to move, and excludes an undone branch", () => {
    const customStart = createGameSession(parseFEN("4k3/8/8/8/8/8/8/R3K3 b - - 0 17"));
    const custom = play(customStart, "e8", "d8");
    expect(formatMoveHistory(custom).map(({ label }) => label)).toEqual(["17... Kd8"]);

    const session = play(
      play(play(createGameSession(), "e2", "e4"), "e7", "e5"),
      "g1", "f3",
    );
    expect(formatMoveHistory(undoSession(session)).map(({ label }) => label)).toEqual(["1. e4", "1... e5"]);
  });
});
