import { describe, expect, it } from "vitest";
import { parseSquare, pieceAt } from "@2d-chess/chess-core";
import { createGameSession, getSessionPosition, playSessionMove } from "./session.js";
import type { StorageLike } from "./persistence.js";
import {
  deletePositionBookmark,
  describeBookmarkedPosition,
  inspectPositionBookmarks,
  POSITION_BOOKMARKS_STORAGE_KEY,
  POSITION_BOOKMARKS_MAX_ITEMS,
  POSITION_BOOKMARKS_SCHEMA,
  POSITION_BOOKMARKS_VERSION,
  resolvePositionBookmark,
  savePositionBookmark,
} from "./position-bookmarks.js";

class MemoryStorage implements StorageLike {
  private values = new Map<string, string>();
  getItem(key: string): string | null { return this.values.get(key) ?? null; }
  setItem(key: string, value: string): void { this.values.set(key, value); }
  removeItem(key: string): void { this.values.delete(key); }
}

const gameAfterOneMove = () => {
  const result = playSessionMove(createGameSession(), { from: parseSquare("e2")!, to: parseSquare("e4")! });
  if (result.kind !== "accepted") throw new Error("Expected the opening move to be accepted.");
  return { id: "game-1", session: result.session };
};

describe("archived position bookmarks", () => {
  it("saves, reloads, deduplicates, and deletes references by game and replay index", () => {
    const storage = new MemoryStorage();
    expect(inspectPositionBookmarks(storage)).toEqual({ status: "available", bookmarks: [] });
    expect(savePositionBookmark("game-1", -1, storage)).toEqual({ status: "saved" });
    expect(savePositionBookmark("game-1", 0, storage)).toEqual({ status: "saved" });
    expect(savePositionBookmark("game-1", 0, storage)).toEqual({ status: "duplicate" });
    expect(inspectPositionBookmarks(storage)).toMatchObject({
      status: "available",
      bookmarks: [{ gameId: "game-1", moveIndex: -1 }, { gameId: "game-1", moveIndex: 0 }],
    });
    expect(deletePositionBookmark({ gameId: "game-1", moveIndex: -1 }, storage)).toEqual({ status: "deleted" });
    expect(deletePositionBookmark({ gameId: "missing", moveIndex: 1 }, storage)).toEqual({ status: "not-found" });
    expect(inspectPositionBookmarks(storage)).toMatchObject({ status: "available", bookmarks: [{ gameId: "game-1", moveIndex: 0 }] });
  });

  it("preserves malformed existing data and rejects invalid references", () => {
    const storage = new MemoryStorage();
    const malformed = JSON.stringify({ schema: POSITION_BOOKMARKS_SCHEMA, version: POSITION_BOOKMARKS_VERSION, bookmarks: [{ gameId: "game-1", moveIndex: -2 }] });
    storage.setItem(POSITION_BOOKMARKS_STORAGE_KEY, malformed);
    expect(inspectPositionBookmarks(storage).status).toBe("invalid");
    expect(savePositionBookmark("game-2", 0, storage).status).toBe("preserved");
    expect(deletePositionBookmark({ gameId: "game-1", moveIndex: -2 }, storage).status).toBe("preserved");
    expect(storage.getItem(POSITION_BOOKMARKS_STORAGE_KEY)).toBe(malformed);
    expect(savePositionBookmark("", 0, new MemoryStorage()).status).toBe("preserved");
    expect(savePositionBookmark("game-1", 2048, new MemoryStorage()).status).toBe("preserved");
  });

  it("rejects duplicate persisted references and unsupported schema versions", () => {
    const storage = new MemoryStorage();
    storage.setItem(POSITION_BOOKMARKS_STORAGE_KEY, JSON.stringify({
      schema: POSITION_BOOKMARKS_SCHEMA,
      version: POSITION_BOOKMARKS_VERSION,
      bookmarks: [{ gameId: "game-1", moveIndex: 0 }, { gameId: "game-1", moveIndex: 0 }],
    }));
    expect(inspectPositionBookmarks(storage)).toMatchObject({ status: "invalid", message: expect.stringMatching(/duplicate/i) });
    storage.setItem(POSITION_BOOKMARKS_STORAGE_KEY, JSON.stringify({ schema: POSITION_BOOKMARKS_SCHEMA, version: 2, bookmarks: [] }));
    expect(inspectPositionBookmarks(storage)).toMatchObject({ status: "invalid", message: expect.stringMatching(/unsupported/i) });
  });

  it("enforces the bounded list size and reports unavailable browser storage", () => {
    const fullStorage = new MemoryStorage();
    const fullValue = JSON.stringify({
      schema: POSITION_BOOKMARKS_SCHEMA,
      version: POSITION_BOOKMARKS_VERSION,
      bookmarks: Array.from({ length: POSITION_BOOKMARKS_MAX_ITEMS }, (_, index) => ({ gameId: `game-${index}`, moveIndex: 0 })),
    });
    fullStorage.setItem(POSITION_BOOKMARKS_STORAGE_KEY, fullValue);
    expect(savePositionBookmark("overflow", 0, fullStorage)).toMatchObject({ status: "full" });
    expect(fullStorage.getItem(POSITION_BOOKMARKS_STORAGE_KEY)).toBe(fullValue);

    const readBlocked: StorageLike = {
      getItem() { throw new Error("blocked"); },
      setItem() { throw new Error("blocked"); },
      removeItem() { throw new Error("blocked"); },
    };
    expect(inspectPositionBookmarks(readBlocked).status).toBe("unavailable");
    const writeBlocked: StorageLike = {
      getItem() { return null; },
      setItem() { throw new Error("quota exceeded"); },
      removeItem() {},
    };
    expect(savePositionBookmark("game-1", 0, writeBlocked).status).toBe("unavailable");
  });

  it("resolves the initial and saved post-move positions in read-only replay, and flags deleted/stale references", () => {
    const game = gameAfterOneMove();
    const start = resolvePositionBookmark({ gameId: "game-1", moveIndex: -1 }, [game]);
    expect(start?.replayIndex).toBe(-1);
    expect(pieceAt(getSessionPosition(start!), parseSquare("e2")!)).toMatchObject({ color: "white", kind: "pawn" });

    const afterMove = resolvePositionBookmark({ gameId: "game-1", moveIndex: 0 }, [game]);
    expect(afterMove?.replayIndex).toBe(0);
    expect(pieceAt(getSessionPosition(afterMove!), parseSquare("e4")!)).toMatchObject({ color: "white", kind: "pawn" });
    expect(resolvePositionBookmark({ gameId: "missing", moveIndex: 0 }, [game])).toBeNull();
    expect(resolvePositionBookmark({ gameId: "game-1", moveIndex: 1 }, [game])).toBeNull();
  });

  it("describes the bookmarked initial and post-move positions clearly", () => {
    expect(describeBookmarkedPosition(-1)).toBe("Start position");
    expect(describeBookmarkedPosition(2)).toBe("After move 3");
  });
});
