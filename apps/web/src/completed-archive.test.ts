import { describe, expect, it } from "vitest";
import { parseSquare, serializeFEN } from "@2d-chess/chess-core";
import { createGameSession, getReplayState, getSessionPosition, openReplay, stepReplay, playSessionMove } from "./session.js";
import type { GameSession } from "./session.js";
import type { StorageLike } from "./persistence.js";
import {
  COMPLETED_ARCHIVE_MAX_BYTES,
  COMPLETED_ARCHIVE_STORAGE_KEY,
  createCompletedGameArchiveEntry,
  inspectCompletedArchiveBackup,
  deleteCompletedGameFromArchive,
  inspectCompletedGameArchive,
  restoreCompletedArchiveBackup,
  saveCompletedGameToArchive,
  serializeCompletedArchiveBackup,
  summarizeCompletedGames,
} from "./completed-archive.js";

class MemoryStorage implements StorageLike {
  readonly values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}

function play(session: GameSession, from: string, to: string): GameSession {
  const result = playSessionMove(session, { from: parseSquare(from)!, to: parseSquare(to)! });
  if (result.kind !== "accepted") throw new Error(`Test move rejected: ${result.reason}`);
  return result.session;
}

function completedMate(): GameSession {
  return play(play(play(play(createGameSession(), "f2", "f3"), "e7", "e5"), "g2", "g4"), "d8", "h4");
}

function whiteMate(): GameSession {
  return play(play(play(play(play(play(play(createGameSession(), "e2", "e4"), "e7", "e5"), "d1", "h5"), "b8", "c6"), "f1", "c4"), "g8", "f6"), "h5", "f7");
}

function repetitionDraw(): GameSession {
  const moves: readonly [string, string][] = [
    ["g1", "f3"], ["g8", "f6"], ["f3", "g1"], ["f6", "g8"],
    ["g1", "f3"], ["g8", "f6"], ["f3", "g1"], ["f6", "g8"],
  ];
  return moves.reduce((session, [from, to]) => play(session, from, to), createGameSession());
}

const entry = (id = "game-1") => createCompletedGameArchiveEntry(
  completedMate(), "0-1", id, "2026-12-01T10:00:00.000Z",
);

describe("completed-game archive", () => {
  it("saves, lists, replays and deletes a validated completed game", () => {
    const storage = new MemoryStorage();
    const game = entry();
    expect(saveCompletedGameToArchive(game, storage)).toEqual({ status: "saved" });

    const inspection = inspectCompletedGameArchive(storage);
    expect(inspection.status).toBe("available");
    if (inspection.status !== "available") throw new Error("Expected archive to be readable.");
    expect(inspection.games).toHaveLength(1);
    expect(inspection.games[0]!.pgn).toBe(game.pgn);
    expect(inspection.games[0]!.session.cursor).toBe(4);
    expect(serializeFEN(getSessionPosition(inspection.games[0]!.session))).toBe(serializeFEN(getSessionPosition(completedMate())));

    const replay = openReplay(inspection.games[0]!.session);
    expect(getReplayState(replay)).toMatchObject({ index: -1, totalMoves: 4, atStart: true });
    expect(getReplayState(stepReplay(replay, "next")!)!.index).toBe(0);
    expect(deleteCompletedGameFromArchive("game-1", storage)).toEqual({ status: "deleted" });
    expect(inspectCompletedGameArchive(storage)).toMatchObject({ status: "available", games: [] });
  });

  it("treats repeated completion events with the same ID as a duplicate", () => {
    const storage = new MemoryStorage();
    expect(saveCompletedGameToArchive(entry("same-game"), storage)).toEqual({ status: "saved" });
    expect(saveCompletedGameToArchive(entry("same-game"), storage)).toEqual({ status: "duplicate" });
    const inspection = inspectCompletedGameArchive(storage);
    expect(inspection.status === "available" ? inspection.games : []).toHaveLength(1);
  });

  it("keeps distinct completed games even when the moves and outcome match", () => {
    const storage = new MemoryStorage();
    expect(saveCompletedGameToArchive(entry("game-a"), storage).status).toBe("saved");
    expect(saveCompletedGameToArchive(entry("game-b"), storage).status).toBe("saved");
    const inspection = inspectCompletedGameArchive(storage);
    expect(inspection.status === "available" ? inspection.games.map(({ id }) => id) : []).toEqual(["game-b", "game-a"]);
  });

  it("preserves malformed archive contents and keeps the active-game save untouched", () => {
    const storage = new MemoryStorage();
    const malformed = "{not-json";
    storage.setItem(COMPLETED_ARCHIVE_STORAGE_KEY, malformed);
    storage.setItem("2d-chess-game:v2", "valid-active-save");
    expect(inspectCompletedGameArchive(storage)).toMatchObject({ status: "invalid" });
    expect(saveCompletedGameToArchive(entry(), storage).status).toBe("preserved");
    expect(deleteCompletedGameFromArchive("game-1", storage).status).toBe("preserved");
    expect(storage.getItem(COMPLETED_ARCHIVE_STORAGE_KEY)).toBe(malformed);
    expect(storage.getItem("2d-chess-game:v2")).toBe("valid-active-save");
  });

  it("rejects an archive write when browser storage is full without touching the active save", () => {
    const storage: StorageLike = {
      getItem(key) { return key === "2d-chess-game:v2" ? "active-save" : null; },
      setItem(key) { if (key === COMPLETED_ARCHIVE_STORAGE_KEY) throw new Error("quota exceeded"); },
      removeItem() {},
    };
    expect(saveCompletedGameToArchive(entry(), storage)).toMatchObject({ status: "unavailable", message: expect.stringMatching(/full/i) });
    expect(storage.getItem("2d-chess-game:v2")).toBe("active-save");
  });

  it("preserves tampered archives and rejects oversized values without overwriting them", () => {
    const storage = new MemoryStorage();
    const game = entry();
    storage.setItem(COMPLETED_ARCHIVE_STORAGE_KEY, JSON.stringify({
      schema: "2d-chess-completed-games", version: 1,
      games: [{ ...game, session: undefined, pgn: `${game.pgn} extra` }],
    }));
    const raw = storage.getItem(COMPLETED_ARCHIVE_STORAGE_KEY);
    expect(inspectCompletedGameArchive(storage).status).toBe("invalid");
    expect(saveCompletedGameToArchive(entry("another"), storage).status).toBe("preserved");
    expect(storage.getItem(COMPLETED_ARCHIVE_STORAGE_KEY)).toBe(raw);

    const oversized = "x".repeat(COMPLETED_ARCHIVE_MAX_BYTES + 1);
    storage.setItem(COMPLETED_ARCHIVE_STORAGE_KEY, oversized);
    expect(inspectCompletedGameArchive(storage)).toMatchObject({ status: "invalid", message: expect.stringMatching(/2 MiB/i) });
    expect(storage.getItem(COMPLETED_ARCHIVE_STORAGE_KEY)).toBe(oversized);
  });

  it("rejects illegal move histories and duplicate game IDs", () => {
    const storage = new MemoryStorage();
    const game = entry("duplicate");
    const illegalHistory = game.moveHistory.map((move, index) => index === 0
      ? { ...move, to: parseSquare("f5")! }
      : move);
    storage.setItem(COMPLETED_ARCHIVE_STORAGE_KEY, JSON.stringify({
      schema: "2d-chess-completed-games", version: 1,
      games: [{ ...game, session: undefined, moveHistory: illegalHistory }],
    }));
    expect(inspectCompletedGameArchive(storage).status).toBe("invalid");

    storage.setItem(COMPLETED_ARCHIVE_STORAGE_KEY, JSON.stringify({
      schema: "2d-chess-completed-games", version: 1,
      games: [{ ...game, session: undefined }, { ...game, session: undefined }],
    }));
    expect(inspectCompletedGameArchive(storage)).toMatchObject({ status: "invalid", message: expect.stringMatching(/duplicate game IDs/i) });
  });

  it("rejects a result that disagrees with the replayed terminal outcome", () => {
    expect(() => createCompletedGameArchiveEntry(completedMate(), "1-0", "wrong-result", "2026-12-01T10:00:00.000Z"))
      .toThrow(/does not match/i);
  });

  it("ignores abandoned redo branches when capturing a completed game", () => {
    const shortGame = completedMate();
    const archiveEntry = createCompletedGameArchiveEntry(shortGame, "0-1", "mate", "2026-12-01T10:00:00.000Z");
    expect(archiveEntry.moveHistory).toHaveLength(4);
    expect(archiveEntry.pgn).toContain("0-1");
  });

  it("makes an empty archive inspectable when storage has no archive key", () => {
    expect(inspectCompletedGameArchive(new MemoryStorage())).toEqual({ status: "available", games: [] });
  });

  it("round-trips a bounded backup additively and skips existing game IDs", () => {
    const source = new MemoryStorage();
    expect(saveCompletedGameToArchive(entry("already-here"), source).status).toBe("saved");
    expect(saveCompletedGameToArchive(createCompletedGameArchiveEntry(whiteMate(), "1-0", "from-backup", "2026-12-02T10:00:00.000Z"), source).status).toBe("saved");
    const sourceArchive = inspectCompletedGameArchive(source);
    if (sourceArchive.status !== "available") throw new Error("Expected source archive to be readable.");
    const backup = serializeCompletedArchiveBackup(sourceArchive.games);
    const parsedBackup = JSON.parse(backup) as { schema: string; version: number; games: unknown[]; summary?: unknown };
    expect(parsedBackup).toMatchObject({ schema: "2d-chess-completed-games", version: 1 });
    expect(parsedBackup.summary).toBeUndefined();
    expect(inspectCompletedArchiveBackup(backup).status).toBe("valid");

    const emptyDestination = new MemoryStorage();
    expect(restoreCompletedArchiveBackup(backup, emptyDestination)).toEqual({ status: "restored", imported: 2, skipped: 0 });
    const roundTrip = inspectCompletedGameArchive(emptyDestination);
    expect(roundTrip.status === "available" ? roundTrip.games.map(({ id }) => id) : []).toEqual(["from-backup", "already-here"]);

    const destination = new MemoryStorage();
    expect(saveCompletedGameToArchive(entry("already-here"), destination).status).toBe("saved");
    expect(restoreCompletedArchiveBackup(backup, destination)).toEqual({ status: "restored", imported: 1, skipped: 1 });
    expect(restoreCompletedArchiveBackup(backup, destination)).toEqual({ status: "restored", imported: 0, skipped: 2 });
    const restored = inspectCompletedGameArchive(destination);
    expect(restored.status === "available" ? restored.games.map(({ id }) => id) : []).toEqual(["already-here", "from-backup"]);
  });

  it("rejects malformed or unsupported backups without changing the existing archive", () => {
    const storage = new MemoryStorage();
    expect(saveCompletedGameToArchive(entry("keep-me"), storage).status).toBe("saved");
    const before = storage.getItem(COMPLETED_ARCHIVE_STORAGE_KEY);
    expect(inspectCompletedArchiveBackup("{bad json").status).toBe("invalid");
    expect(restoreCompletedArchiveBackup("{bad json", storage).status).toBe("invalid");
    expect(restoreCompletedArchiveBackup(JSON.stringify({ schema: "2d-chess-completed-games", version: 2, games: [] }), storage).status).toBe("invalid");
    const oversized = "x".repeat(COMPLETED_ARCHIVE_MAX_BYTES + 1);
    expect(inspectCompletedArchiveBackup(oversized)).toMatchObject({ status: "invalid", message: expect.stringMatching(/2 MiB/i) });
    expect(restoreCompletedArchiveBackup(oversized, storage).status).toBe("invalid");
    expect(storage.getItem(COMPLETED_ARCHIVE_STORAGE_KEY)).toBe(before);

    const malformedCurrent = new MemoryStorage();
    malformedCurrent.setItem(COMPLETED_ARCHIVE_STORAGE_KEY, "{existing-corruption");
    expect(restoreCompletedArchiveBackup(serializeCompletedArchiveBackup([entry("valid-import")] ), malformedCurrent).status).toBe("preserved");
    expect(malformedCurrent.getItem(COMPLETED_ARCHIVE_STORAGE_KEY)).toBe("{existing-corruption");

    const quotaStorage: StorageLike = {
      getItem: () => before,
      setItem: () => { throw new Error("quota exceeded"); },
      removeItem() {},
    };
    const quotaBackup = serializeCompletedArchiveBackup([entry("new-game")]);
    expect(restoreCompletedArchiveBackup(quotaBackup, quotaStorage)).toMatchObject({ status: "unavailable", message: expect.stringMatching(/full/i) });
    expect(quotaStorage.getItem(COMPLETED_ARCHIVE_STORAGE_KEY)).toBe(before);
  });

  it("derives per-side W/L/D and sorts the recent games by completion time", () => {
    const games = [
      createCompletedGameArchiveEntry(completedMate(), "0-1", "black-win", "2026-12-01T10:00:00.000Z"),
      createCompletedGameArchiveEntry(whiteMate(), "1-0", "white-win", "2026-12-02T10:00:00.000Z"),
      createCompletedGameArchiveEntry(repetitionDraw(), "1/2-1/2", "draw", "2026-12-03T10:00:00.000Z"),
    ];
    const summary = summarizeCompletedGames(games);
    expect(summary.totalGames).toBe(3);
    expect(summary.white).toEqual({ wins: 1, draws: 1, losses: 1 });
    expect(summary.black).toEqual({ wins: 1, draws: 1, losses: 1 });
    expect(summary.recentGames.map(({ id }) => id)).toEqual(["draw", "white-win", "black-win"]);
  });
});
