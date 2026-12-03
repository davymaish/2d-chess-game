import type { GameSession } from "./session.js";
import { openReplay, seekReplay } from "./session.js";
import type { StorageLike } from "./persistence.js";
import { COMPLETED_ARCHIVE_MAX_MOVES } from "./completed-archive.js";

export const POSITION_BOOKMARKS_SCHEMA = "2d-chess-position-bookmarks";
export const POSITION_BOOKMARKS_VERSION = 1;
export const POSITION_BOOKMARKS_STORAGE_KEY = "2d-chess:position-bookmarks:v1";
export const POSITION_BOOKMARKS_MAX_BYTES = 64 * 1024;
export const POSITION_BOOKMARKS_MAX_ITEMS = 500;
export const POSITION_BOOKMARKS_MAX_MOVE_INDEX = COMPLETED_ARCHIVE_MAX_MOVES - 1;

export interface PositionBookmark {
  readonly gameId: string;
  /** Replay index: -1 is the initial position; 0 and above identify a position after that ply. */
  readonly moveIndex: number;
}

export type PositionBookmarkInspection =
  | { readonly status: "available"; readonly bookmarks: readonly PositionBookmark[] }
  | { readonly status: "invalid" | "unavailable"; readonly message: string };

export type PositionBookmarkWriteResult =
  | { readonly status: "saved" | "duplicate" }
  | { readonly status: "full" | "preserved" | "unavailable"; readonly message: string };

export type PositionBookmarkDeleteResult =
  | { readonly status: "deleted" | "not-found" }
  | { readonly status: "preserved" | "unavailable"; readonly message: string };

interface PersistedBookmarks {
  readonly schema: typeof POSITION_BOOKMARKS_SCHEMA;
  readonly version: typeof POSITION_BOOKMARKS_VERSION;
  readonly bookmarks: readonly PositionBookmark[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

function getStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  try { return globalThis.localStorage; }
  catch { return null; }
}

function bookmarkKey(bookmark: PositionBookmark): string {
  return JSON.stringify([bookmark.gameId, bookmark.moveIndex]);
}

function normalizeBookmarks(serialized: string): readonly PositionBookmark[] {
  if (byteLength(serialized) > POSITION_BOOKMARKS_MAX_BYTES) {
    throw new TypeError("Position bookmarks exceed the 64 KiB storage limit.");
  }
  let raw: unknown;
  try { raw = JSON.parse(serialized) as unknown; }
  catch { throw new SyntaxError("Position bookmarks are not valid JSON."); }
  if (!isRecord(raw) || raw.schema !== POSITION_BOOKMARKS_SCHEMA || raw.version !== POSITION_BOOKMARKS_VERSION) {
    throw new TypeError("Position bookmark schema or version is unsupported.");
  }
  if (!Array.isArray(raw.bookmarks)) throw new TypeError("Position bookmarks must be an array.");
  if (raw.bookmarks.length > POSITION_BOOKMARKS_MAX_ITEMS) {
    throw new TypeError(`Position bookmarks cannot contain more than ${POSITION_BOOKMARKS_MAX_ITEMS} items.`);
  }
  const seen = new Set<string>();
  const bookmarks = raw.bookmarks.map((value): PositionBookmark => {
    if (!isRecord(value) || typeof value.gameId !== "string" || value.gameId.length < 1 || value.gameId.length > 160) {
      throw new TypeError("A position bookmark has an invalid archived-game ID.");
    }
    if (!Number.isInteger(value.moveIndex) || (value.moveIndex as number) < -1 || (value.moveIndex as number) > POSITION_BOOKMARKS_MAX_MOVE_INDEX) {
      throw new TypeError("A position bookmark has an invalid move index.");
    }
    const bookmark = Object.freeze({ gameId: value.gameId, moveIndex: value.moveIndex as number });
    const key = bookmarkKey(bookmark);
    if (seen.has(key)) throw new TypeError("Position bookmarks contain a duplicate game position.");
    seen.add(key);
    return bookmark;
  });
  return Object.freeze(bookmarks);
}

function serializeBookmarks(bookmarks: readonly PositionBookmark[]): string {
  const serialized = JSON.stringify({
    schema: POSITION_BOOKMARKS_SCHEMA,
    version: POSITION_BOOKMARKS_VERSION,
    bookmarks,
  } satisfies PersistedBookmarks);
  if (byteLength(serialized) > POSITION_BOOKMARKS_MAX_BYTES) {
    throw new TypeError("Position bookmarks would exceed the 64 KiB storage limit.");
  }
  return serialized;
}

/** Read and validate the bounded browser-local list without changing invalid data. */
export function inspectPositionBookmarks(storageInput?: StorageLike | null): PositionBookmarkInspection {
  const storage = getStorage(storageInput);
  if (!storage) return { status: "unavailable", message: "Browser storage is unavailable for position bookmarks." };
  let serialized: string | null;
  try { serialized = storage.getItem(POSITION_BOOKMARKS_STORAGE_KEY); }
  catch { return { status: "unavailable", message: "Position bookmarks could not be read from browser storage." }; }
  if (serialized === null) return { status: "available", bookmarks: Object.freeze([]) };
  try { return { status: "available", bookmarks: normalizeBookmarks(serialized) }; }
  catch (error) {
    return { status: "invalid", message: error instanceof Error ? error.message : "Position bookmarks are invalid." };
  }
}

/** Save only a reference to an existing archived-game ID and replay position. */
export function savePositionBookmark(
  gameId: string,
  moveIndex: number,
  storageInput?: StorageLike | null,
): PositionBookmarkWriteResult {
  if (typeof gameId !== "string" || gameId.length < 1 || gameId.length > 160
    || !Number.isInteger(moveIndex) || moveIndex < -1 || moveIndex > POSITION_BOOKMARKS_MAX_MOVE_INDEX) {
    return { status: "preserved", message: "The archived game or replay position is invalid; no bookmark was saved." };
  }
  const storage = getStorage(storageInput);
  if (!storage) return { status: "unavailable", message: "Browser storage is unavailable for position bookmarks." };
  const current = inspectPositionBookmarks(storage);
  if (current.status !== "available") {
    return current.status === "invalid"
      ? { status: "preserved", message: `Existing bookmarks were left untouched. ${current.message}` }
      : { status: "unavailable", message: current.message };
  }
  const bookmark = Object.freeze({ gameId, moveIndex });
  if (current.bookmarks.some((existing) => bookmarkKey(existing) === bookmarkKey(bookmark))) return { status: "duplicate" };
  if (current.bookmarks.length >= POSITION_BOOKMARKS_MAX_ITEMS) {
    return { status: "full", message: `The bookmark list is limited to ${POSITION_BOOKMARKS_MAX_ITEMS} positions.` };
  }
  try { storage.setItem(POSITION_BOOKMARKS_STORAGE_KEY, serializeBookmarks([...current.bookmarks, bookmark])); }
  catch { return { status: "unavailable", message: "Position bookmark could not be saved; browser storage may be blocked or full." }; }
  return { status: "saved" };
}

/** Delete one saved reference; deleting an archive game leaves its bookmark available for cleanup. */
export function deletePositionBookmark(
  bookmark: PositionBookmark,
  storageInput?: StorageLike | null,
): PositionBookmarkDeleteResult {
  const storage = getStorage(storageInput);
  if (!storage) return { status: "unavailable", message: "Browser storage is unavailable for position bookmarks." };
  const current = inspectPositionBookmarks(storage);
  if (current.status !== "available") {
    return current.status === "invalid"
      ? { status: "preserved", message: `Existing bookmarks were left untouched. ${current.message}` }
      : { status: "unavailable", message: current.message };
  }
  const next = current.bookmarks.filter((existing) => bookmarkKey(existing) !== bookmarkKey(bookmark));
  if (next.length === current.bookmarks.length) return { status: "not-found" };
  try { storage.setItem(POSITION_BOOKMARKS_STORAGE_KEY, serializeBookmarks(next)); }
  catch { return { status: "unavailable", message: "Position bookmark could not be deleted; browser storage may be blocked or full." }; }
  return { status: "deleted" };
}

/** Reopen a saved reference in read-only replay, or return null if its game/position is gone. */
export function resolvePositionBookmark(
  bookmark: PositionBookmark,
  games: readonly { readonly id: string; readonly session: GameSession }[],
): GameSession | null {
  const game = games.find((candidate) => candidate.id === bookmark.gameId);
  return game ? seekReplay(openReplay(game.session), bookmark.moveIndex) : null;
}

export function describeBookmarkedPosition(moveIndex: number): string {
  return moveIndex === -1 ? "Start position" : `After move ${moveIndex + 1}`;
}
