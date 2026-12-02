import { createPosition, formatSquare, parseFEN, parseSquare, serializeFEN } from "@2d-chess/chess-core";
import type { Color, MoveRecord, Position, PromotionPieceKind, Square } from "@2d-chess/chess-core";
import { parsePGN } from "@2d-chess/chess-core";
import { closeReplay, createGameSession, getMoveHistory, getSessionStatus, playSessionMove } from "./session.js";
import type { GameSession } from "./session.js";
import { serializeSessionPGN } from "./pgn-session.js";
import type { StorageLike } from "./persistence.js";

export const COMPLETED_ARCHIVE_SCHEMA = "2d-chess-completed-games";
export const COMPLETED_ARCHIVE_VERSION = 1;
export const COMPLETED_ARCHIVE_STORAGE_KEY = "2d-chess:completed-games:v1";
export const COMPLETED_ARCHIVE_MAX_BYTES = 2 * 1024 * 1024;
export const COMPLETED_ARCHIVE_MAX_GAMES = 100;
export const COMPLETED_ARCHIVE_MAX_MOVES = 2048;

export type CompletedGameResult = "1-0" | "0-1" | "1/2-1/2";

export interface CompletedGameArchiveEntry {
  readonly id: string;
  readonly completedAt: string;
  readonly result: CompletedGameResult;
  readonly initialPosition: Position;
  readonly moveHistory: readonly MoveRecord[];
  readonly pgn: string;
  /** Reconstructed, validated timeline. This field is never persisted. */
  readonly session: GameSession;
}

export type ArchiveInspection =
  | { readonly status: "available"; readonly games: readonly CompletedGameArchiveEntry[] }
  | { readonly status: "invalid" | "unavailable"; readonly message: string };

export type ArchiveWriteResult =
  | { readonly status: "saved" }
  | { readonly status: "duplicate" }
  | { readonly status: "full"; readonly message: string }
  | { readonly status: "preserved" | "unavailable"; readonly message: string };

export type ArchiveDeleteResult =
  | { readonly status: "deleted" | "not-found" }
  | { readonly status: "preserved" | "unavailable"; readonly message: string };

export type ArchiveBackupInspection =
  | { readonly status: "valid"; readonly games: readonly CompletedGameArchiveEntry[] }
  | { readonly status: "invalid"; readonly message: string };

export type ArchiveRestoreResult =
  | { readonly status: "restored"; readonly imported: number; readonly skipped: number }
  | { readonly status: "invalid" | "preserved" | "unavailable" | "full"; readonly message: string };

export interface SideGameRecord {
  readonly wins: number;
  readonly draws: number;
  readonly losses: number;
}

export interface CompletedGameArchiveSummary {
  readonly totalGames: number;
  readonly white: SideGameRecord;
  readonly black: SideGameRecord;
  readonly recentGames: readonly CompletedGameArchiveEntry[];
}

interface PersistedGame {
  readonly id: string;
  readonly completedAt: string;
  readonly result: CompletedGameResult;
  readonly initialPosition: Position;
  readonly moveHistory: readonly MoveRecord[];
  readonly pgn: string;
}

const RESULTS: readonly CompletedGameResult[] = ["1-0", "0-1", "1/2-1/2"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fail(message: string): never {
  throw new TypeError(message);
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

function getStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  try { return globalThis.localStorage; }
  catch { return null; }
}

function isCompletedResult(value: unknown): value is CompletedGameResult {
  return typeof value === "string" && RESULTS.includes(value as CompletedGameResult);
}

function isCanonicalTimestamp(value: unknown): value is string {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) return false;
  try { return new Date(Date.parse(value)).toISOString() === value; }
  catch { return false; }
}

function normalizePosition(value: unknown): Position {
  const validated = createPosition(value as Parameters<typeof createPosition>[0]);
  if (!validated.ok) fail(`Archive starting position is invalid: ${validated.errors.map(({ message }) => message).join("; ")}`);
  const fen = serializeFEN(validated.position);
  return parseFEN(fen);
}

function normalizeIntent(value: unknown): { from: Square; to: Square; promotion?: PromotionPieceKind } {
  if (!isRecord(value) || !isRecord(value.from) || !isRecord(value.to)) fail("Archived move must contain valid from and to squares.");
  const from = parseSquare(`${String(value.from.file)}${String(value.from.rank)}`);
  const to = parseSquare(`${String(value.to.file)}${String(value.to.rank)}`);
  if (!from || !to) fail("Archived move contains an invalid square.");
  if (value.promotion !== undefined && !["queen", "rook", "bishop", "knight"].includes(String(value.promotion))) {
    fail("Archived move contains an invalid promotion piece.");
  }
  return value.promotion === undefined
    ? { from, to }
    : { from, to, promotion: value.promotion as PromotionPieceKind };
}

function matchesMove(raw: unknown, actual: MoveRecord): boolean {
  if (!isRecord(raw) || !isRecord(raw.piece)) return false;
  const captured = raw.capturedPiece;
  const sameCaptured = captured === undefined
    ? actual.capturedPiece === undefined
    : isRecord(captured) && captured.color === actual.capturedPiece?.color && captured.kind === actual.capturedPiece?.kind;
  const sameSquare = (value: unknown, square: Square) => isRecord(value)
    && value.file === square.file && value.rank === square.rank;
  return sameSquare(raw.from, actual.from)
    && sameSquare(raw.to, actual.to)
    && raw.piece.color === actual.piece.color
    && raw.piece.kind === actual.piece.kind
    && sameCaptured
    && raw.promotion === actual.promotion;
}

function replayHistory(initialPosition: Position, rawMoves: unknown): GameSession {
  if (!Array.isArray(rawMoves)) fail("Archive move history must be an array.");
  if (rawMoves.length > COMPLETED_ARCHIVE_MAX_MOVES) fail(`Archive games cannot exceed ${COMPLETED_ARCHIVE_MAX_MOVES} moves.`);
  let session = createGameSession(initialPosition);
  for (const [index, rawMove] of rawMoves.entries()) {
    const intent = normalizeIntent(rawMove);
    const result = playSessionMove(session, intent);
    if (result.kind !== "accepted") fail(`Archived move ${index + 1} cannot be replayed: ${result.reason}.`);
    const actual = result.session.snapshots[result.session.cursor]!.move!;
    if (!matchesMove(rawMove, actual)) fail(`Archived move ${index + 1} does not match the legal transition.`);
    session = result.session;
  }
  return session;
}

function assertResultMatches(session: GameSession, result: CompletedGameResult): void {
  const status = getSessionStatus(session);
  if (status.kind === "invalid-position") fail("Archive replay ends in an invalid position.");
  const expected: CompletedGameResult | null = status.kind === "checkmate"
    ? status.winner === "white" ? "1-0" : "0-1"
    : status.kind === "stalemate" || status.kind === "draw" ? "1/2-1/2" : null;
  if (expected !== null && expected !== result) fail("Archived result does not match the replayed game outcome.");
  // An active board status is valid here for games decided by a clock timeout.
}

function persistedFields(entry: CompletedGameArchiveEntry): PersistedGame {
  return {
    id: entry.id,
    completedAt: entry.completedAt,
    result: entry.result,
    initialPosition: entry.initialPosition,
    moveHistory: entry.moveHistory,
    pgn: entry.pgn,
  };
}

function normalizeGame(value: unknown): CompletedGameArchiveEntry {
  if (!isRecord(value)) fail("Each archived game must be an object.");
  if (typeof value.id !== "string" || value.id.length < 1 || value.id.length > 160) fail("Archived game ID is invalid.");
  if (!isCanonicalTimestamp(value.completedAt)) fail("Archived completion timestamp is invalid.");
  if (!isCompletedResult(value.result)) fail("Archived game result is invalid.");
  const initialPosition = normalizePosition(value.initialPosition);
  const session = replayHistory(initialPosition, value.moveHistory);
  assertResultMatches(session, value.result);
  const moveHistory = getMoveHistory(session);
  const pgn = serializeSessionPGN(session, value.result);
  if (typeof value.pgn !== "string" || value.pgn !== pgn) fail("Archived PGN does not match its validated move history.");
  const parsed = parsePGN(pgn);
  if (parsed.result !== value.result) fail("Archived PGN result is inconsistent.");
  return Object.freeze({
    id: value.id,
    completedAt: value.completedAt,
    result: value.result,
    initialPosition,
    moveHistory: Object.freeze([...moveHistory]),
    pgn,
    session,
  });
}

function parseArchive(serialized: string): readonly CompletedGameArchiveEntry[] {
  if (byteLength(serialized) > COMPLETED_ARCHIVE_MAX_BYTES) fail("Completed-game archive exceeds the 2 MiB limit.");
  let raw: unknown;
  try { raw = JSON.parse(serialized) as unknown; }
  catch { throw new SyntaxError("Completed-game archive is not valid JSON."); }
  if (!isRecord(raw) || raw.schema !== COMPLETED_ARCHIVE_SCHEMA || raw.version !== COMPLETED_ARCHIVE_VERSION) {
    fail("Completed-game archive schema or version is unsupported.");
  }
  if (!Array.isArray(raw.games)) fail("Completed-game archive must contain a games array.");
  if (raw.games.length > COMPLETED_ARCHIVE_MAX_GAMES) fail(`Completed-game archive cannot contain more than ${COMPLETED_ARCHIVE_MAX_GAMES} games.`);
  const games = raw.games.map(normalizeGame);
  const ids = new Set<string>();
  for (const game of games) {
    if (ids.has(game.id)) fail("Completed-game archive contains duplicate game IDs.");
    ids.add(game.id);
  }
  return Object.freeze(games);
}

function serializeArchive(games: readonly CompletedGameArchiveEntry[]): string {
  const serialized = JSON.stringify({
    schema: COMPLETED_ARCHIVE_SCHEMA,
    version: COMPLETED_ARCHIVE_VERSION,
    games: games.map(persistedFields),
  });
  if (byteLength(serialized) > COMPLETED_ARCHIVE_MAX_BYTES) fail("Completed-game archive would exceed the 2 MiB limit.");
  return serialized;
}

/** Serialize the current schema/version only; no clock, active save, or duplicate statistics are included. */
export function serializeCompletedArchiveBackup(games: readonly CompletedGameArchiveEntry[]): string {
  if (games.length > COMPLETED_ARCHIVE_MAX_GAMES) fail(`Completed-game archive cannot contain more than ${COMPLETED_ARCHIVE_MAX_GAMES} games.`);
  const normalized = games.map((game) => normalizeGame(persistedFields(game)));
  const ids = new Set<string>();
  for (const game of normalized) {
    if (ids.has(game.id)) fail("Completed-game archive contains duplicate game IDs.");
    ids.add(game.id);
  }
  return serializeArchive(normalized);
}

/** Validate a complete backup against the current bounded schema before any restore is attempted. */
export function inspectCompletedArchiveBackup(serialized: string): ArchiveBackupInspection {
  try { return { status: "valid", games: parseArchive(serialized) }; }
  catch (error) {
    return { status: "invalid", message: error instanceof Error ? error.message : "Completed-game backup could not be validated." };
  }
}

/** Restore additively. All backup and existing data are validated and limits checked before the single write. */
export function restoreCompletedArchiveBackup(
  serialized: string,
  storageInput?: StorageLike | null,
): ArchiveRestoreResult {
  const backup = inspectCompletedArchiveBackup(serialized);
  if (backup.status !== "valid") return { status: "invalid", message: backup.message };
  const storage = getStorage(storageInput);
  if (!storage) return { status: "unavailable", message: "Browser storage is unavailable." };
  let raw: string | null;
  try { raw = storage.getItem(COMPLETED_ARCHIVE_STORAGE_KEY); }
  catch { return { status: "unavailable", message: "Completed games could not be read from browser storage." }; }
  let existing: readonly CompletedGameArchiveEntry[];
  try { existing = raw === null ? [] : parseArchive(raw); }
  catch (error) {
    return { status: "preserved", message: error instanceof Error ? error.message : "Invalid archive was left untouched." };
  }

  const existingIds = new Set(existing.map((game) => game.id));
  const additions = backup.games.filter((game) => !existingIds.has(game.id));
  const skipped = backup.games.length - additions.length;
  if (additions.length === 0) return { status: "restored", imported: 0, skipped };
  const merged = [...existing, ...additions];
  if (merged.length > COMPLETED_ARCHIVE_MAX_GAMES) {
    return { status: "full", message: `Restoring these games would exceed the ${COMPLETED_ARCHIVE_MAX_GAMES}-game archive limit.` };
  }
  let next: string;
  try { next = serializeArchive(merged); }
  catch (error) {
    return { status: "full", message: error instanceof Error ? error.message : "Restored archive would exceed its storage limit." };
  }
  try { storage.setItem(COMPLETED_ARCHIVE_STORAGE_KEY, next); }
  catch { return { status: "unavailable", message: "Backup could not be restored; browser storage may be blocked or full." }; }
  return { status: "restored", imported: additions.length, skipped };
}

/** Derive totals and a date-sorted recent list from archive entries; nothing is separately persisted. */
export function summarizeCompletedGames(games: readonly CompletedGameArchiveEntry[]): CompletedGameArchiveSummary {
  let whiteWins = 0;
  let blackWins = 0;
  let draws = 0;
  for (const game of games) {
    if (game.result === "1-0") whiteWins += 1;
    else if (game.result === "0-1") blackWins += 1;
    else draws += 1;
  }
  return {
    totalGames: games.length,
    white: { wins: whiteWins, draws, losses: blackWins },
    black: { wins: blackWins, draws, losses: whiteWins },
    recentGames: [...games]
      .sort((left, right) => Date.parse(right.completedAt) - Date.parse(left.completedAt))
      .slice(0, 5),
  };
}

/** Build and validate an immutable archive item from a completed live timeline. */
export function createCompletedGameArchiveEntry(
  session: GameSession,
  result: CompletedGameResult,
  id: string,
  completedAt = new Date().toISOString(),
): CompletedGameArchiveEntry {
  const active = closeReplay(session);
  const initialPosition = active.snapshots[0]?.position;
  if (!initialPosition) fail("Completed game has no starting position.");
  const canonicalInitial = normalizePosition(initialPosition);
  const history = getMoveHistory(active);
  const pgn = serializeSessionPGN(active, result);
  return normalizeGame({
    id,
    completedAt,
    result,
    initialPosition: canonicalInitial,
    moveHistory: history,
    pgn,
  });
}

/** Inspect the archive without altering malformed or unsupported contents. */
export function inspectCompletedGameArchive(storageInput?: StorageLike | null): ArchiveInspection {
  const storage = getStorage(storageInput);
  if (!storage) return { status: "unavailable", message: "Browser storage is unavailable." };
  let raw: string | null;
  try { raw = storage.getItem(COMPLETED_ARCHIVE_STORAGE_KEY); }
  catch { return { status: "unavailable", message: "Completed games could not be read from browser storage." }; }
  if (raw === null) return { status: "available", games: Object.freeze([]) };
  try { return { status: "available", games: parseArchive(raw) }; }
  catch (error) {
    return { status: "invalid", message: error instanceof Error ? error.message : "Completed-game archive could not be read." };
  }
}

/** Save by a stable completion ID; all validation and size checks precede the single storage write. */
export function saveCompletedGameToArchive(
  entryInput: CompletedGameArchiveEntry,
  storageInput?: StorageLike | null,
): ArchiveWriteResult {
  const storage = getStorage(storageInput);
  if (!storage) return { status: "unavailable", message: "Browser storage is unavailable." };
  const entry = normalizeGame(persistedFields(entryInput));
  let raw: string | null;
  try { raw = storage.getItem(COMPLETED_ARCHIVE_STORAGE_KEY); }
  catch { return { status: "unavailable", message: "Completed games could not be read from browser storage." }; }
  let existing: readonly CompletedGameArchiveEntry[];
  try { existing = raw === null ? [] : parseArchive(raw); }
  catch (error) { return { status: "preserved", message: error instanceof Error ? error.message : "Invalid archive was left untouched." }; }
  if (existing.some((game) => game.id === entry.id)) return { status: "duplicate" };
  if (existing.length >= COMPLETED_ARCHIVE_MAX_GAMES) {
    return { status: "full", message: `The archive already contains ${COMPLETED_ARCHIVE_MAX_GAMES} games. Delete a game before adding another.` };
  }
  let serialized: string;
  try { serialized = serializeArchive([entry, ...existing]); }
  catch (error) { return { status: "full", message: error instanceof Error ? error.message : "Archive is at its storage limit." }; }
  try { storage.setItem(COMPLETED_ARCHIVE_STORAGE_KEY, serialized); }
  catch { return { status: "unavailable", message: "Completed game could not be saved; browser storage may be blocked or full." }; }
  return { status: "saved" };
}

/** Delete one item; malformed archives remain untouched for recovery. */
export function deleteCompletedGameFromArchive(
  id: string,
  storageInput?: StorageLike | null,
): ArchiveDeleteResult {
  const storage = getStorage(storageInput);
  if (!storage) return { status: "unavailable", message: "Browser storage is unavailable." };
  let raw: string | null;
  try { raw = storage.getItem(COMPLETED_ARCHIVE_STORAGE_KEY); }
  catch { return { status: "unavailable", message: "Completed games could not be read from browser storage." }; }
  if (raw === null) return { status: "not-found" };
  let games: readonly CompletedGameArchiveEntry[];
  try { games = parseArchive(raw); }
  catch (error) { return { status: "preserved", message: error instanceof Error ? error.message : "Invalid archive was left untouched." }; }
  if (!games.some((game) => game.id === id)) return { status: "not-found" };
  const remaining = games.filter((game) => game.id !== id);
  try {
    if (remaining.length === 0) storage.removeItem(COMPLETED_ARCHIVE_STORAGE_KEY);
    else storage.setItem(COMPLETED_ARCHIVE_STORAGE_KEY, serializeArchive(remaining));
  } catch { return { status: "unavailable", message: "Completed game could not be deleted from browser storage." }; }
  return { status: "deleted" };
}

export function completedGameResultLabel(result: CompletedGameResult): string {
  if (result === "1-0") return "White won";
  if (result === "0-1") return "Black won";
  return "Draw";
}

export function completedGameLabel(entry: CompletedGameArchiveEntry): string {
  const date = new Date(entry.completedAt).toLocaleDateString();
  const plies = entry.moveHistory.length;
  const moves = Math.ceil(plies / 2);
  return `${date} · ${completedGameResultLabel(entry.result)} · ${moves} ${moves === 1 ? "move" : "moves"}`;
}
