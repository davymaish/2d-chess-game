import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  formatSquare,
  parsePGN,
  pieceAt,
  serializeFEN,
} from "@2d-chess/chess-core";
import type { MoveIntent, PGNResult, ParsedPGN, PromotionPieceKind, Square } from "@2d-chess/chess-core";
import { legalIntentsFrom } from "./game.js";
import { formatMoveHistory } from "./move-history.js";
import { isCurrentComputerResponse, randomLegalMove, scheduleComputerResponse } from "./computer-opponent.js";
import { FEN_REPLACEMENT_CONFIRMATION, hasFenReplacementProgress, prepareFenImport } from "./fen-import.js";
import { createPositionLink, readPositionLink } from "./position-link.js";
import { serializeSessionPGN } from "./pgn-session.js";
import { inspectGameSaveStorage, saveGameToStorage } from "./persistence.js";
import type { SaveInspection } from "./persistence.js";
import { arrowKeySquare, orientedBoardSquares } from "./orientation.js";
import type { BoardOrientation } from "./orientation.js";
import {
  CHESS_CLOCK_PRESETS,
  alignClockSide,
  createChessClock,
  formatClockTime,
  getTimeoutOutcome,
  pauseClock,
  startClock,
  switchClockSide,
  tickClock,
} from "./clock.js";
import type { ClockPresetId } from "./clock.js";
import {
  completedGameLabel,
  completedGameResultLabel,
  createCompletedGameArchiveEntry,
  inspectCompletedArchiveBackup,
  deleteCompletedGameFromArchive,
  inspectCompletedGameArchive,
  restoreCompletedArchiveBackup,
  saveCompletedGameToArchive,
  serializeCompletedArchiveBackup,
  summarizeCompletedGames,
  COMPLETED_ARCHIVE_MAX_BYTES,
} from "./completed-archive.js";
import type { CompletedGameArchiveEntry, CompletedGameResult } from "./completed-archive.js";
import {
  deletePositionBookmark,
  describeBookmarkedPosition,
  inspectPositionBookmarks,
  resolvePositionBookmark,
  savePositionBookmark,
} from "./position-bookmarks.js";
import type { PositionBookmark } from "./position-bookmarks.js";
import {
  POSITION_SETUP_CONFIRMATION,
  POSITION_SETUP_PIECES,
  createPositionDraft,
  preparePositionSetup,
  pieceAtDraft,
  placeDraftPiece,
  setDraftActiveColor,
  setDraftCastlingRight,
} from "./position-setup.js";
import type { PositionDraft } from "./position-setup.js";
import {
  closeReplay,
  createGameSession,
  firstReplayPosition,
  getMoveHistory,
  getReplayState,
  getSessionPosition,
  getSessionStatus,
  lastReplayPosition,
  openReplay,
  playSessionMove,
  redoSession,
  seekReplay,
  stepReplay,
  undoSession,
} from "./session.js";
import "./style.css";

const GLYPHS: Record<string, string> = {
  "white-king": "♔", "white-queen": "♕", "white-rook": "♖", "white-bishop": "♗", "white-knight": "♘", "white-pawn": "♙",
  "black-king": "♚", "black-queen": "♛", "black-rook": "♜", "black-bishop": "♝", "black-knight": "♞", "black-pawn": "♟",
};
const PROMOTION_OPTIONS: readonly PromotionPieceKind[] = ["queen", "rook", "bishop", "knight"];
const label = (kind: string) => kind[0]!.toUpperCase() + kind.slice(1);

type PendingPromotion = { readonly from: Square; readonly to: Square };

function statusText(kind: ReturnType<typeof getSessionStatus>["kind"], detail?: string): string {
  if (kind === "check") return "Check";
  if (kind === "checkmate") return `Checkmate — ${detail} wins`;
  if (kind === "stalemate") return "Draw — stalemate";
  if (kind === "draw") return `Draw — ${detail}`;
  if (kind === "invalid-position") return "Position error";
  return "In progress";
}

function completedResult(status: ReturnType<typeof getSessionStatus>, timeout: ReturnType<typeof getTimeoutOutcome> | null): CompletedGameResult | null {
  if (timeout) return timeout.kind === "draw" ? "1/2-1/2" : timeout.winner === "white" ? "1-0" : "0-1";
  if (status.kind === "checkmate") return status.winner === "white" ? "1-0" : "0-1";
  if (status.kind === "draw" || status.kind === "stalemate") return "1/2-1/2";
  return null;
}

function runtimeId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function App() {
  const [initialSave] = useState<SaveInspection>(() => inspectGameSaveStorage());
  const restored = initialSave.status === "available" ? initialSave.save : null;
  const [session, setSession] = useState(() => restored?.session ?? createGameSession());
  const [pendingPromotion, setPendingPromotion] = useState<PendingPromotion | null>(null);
  const [computerOpponentEnabled, setComputerOpponentEnabled] = useState(false);
  const [keyboardFocusSquare, setKeyboardFocusSquare] = useState<Square>(() => orientedBoardSquares("white")[0]!);
  const [selectedSquare, setSelectedSquare] = useState<Square | null>(null);
  const [clockPreset, setClockPreset] = useState<ClockPresetId>(() => restored?.clockPreset ?? "blitz-5-0");
  const [clock, setClock] = useState(() => restored?.clock ?? createChessClock("blitz-5-0"));
  const [orientation, setOrientation] = useState<BoardOrientation>("white");
  const [fenText, setFenText] = useState("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1");
  const [fenMessage, setFenMessage] = useState("");
  const [shareLink, setShareLink] = useState("");
  const [pgnText, setPgnText] = useState("");
  const [pgnMessage, setPgnMessage] = useState("");
  const [pgnPreview, setPgnPreview] = useState<ParsedPGN | null>(null);
  const [archiveInspection, setArchiveInspection] = useState(() => inspectCompletedGameArchive());
  const [bookmarkInspection, setBookmarkInspection] = useState(() => inspectPositionBookmarks());
  const [archivePanelOpen, setArchivePanelOpen] = useState(false);
  const [archiveNotice, setArchiveNotice] = useState("");
  const [pendingArchiveEntry, setPendingArchiveEntry] = useState<CompletedGameArchiveEntry | null>(null);
  const archiveBackupInputRef = useRef<HTMLInputElement | null>(null);
  const [archiveReplay, setArchiveReplay] = useState<{ readonly id: string; readonly session: ReturnType<typeof createGameSession> } | null>(null);
  const [gameInstanceId, setGameInstanceId] = useState(runtimeId);
  const archivedCompletionIds = useRef(new Map<string, string>());
  const completionEffectSignature = useRef<string | null>(null);
  const positionLinkHandled = useRef(false);
  const [setupDraft, setSetupDraft] = useState<PositionDraft | null>(null);
  const [setupTool, setSetupTool] = useState<PositionDraft["pieces"][number]["piece"] | "erase" | null>(null);
  const [setupMessage, setSetupMessage] = useState("");
  const promotionDialogRef = useRef<HTMLElement | null>(null);
  const promotionReturnFocusRef = useRef<string | null>(null);
  const computerResponseCancelRef = useRef<() => void>(() => undefined);
  const finishMoveRef = useRef<(intent: MoveIntent) => void>(() => undefined);
  const [saveNotice, setSaveNotice] = useState(() => initialSave.status === "available"
    ? "Saved game restored. The clock is paused; offline time is not charged."
    : initialSave.status === "legacy" ? initialSave.message
      : initialSave.status === "invalid" || initialSave.status === "outdated"
        ? `Saved data was preserved: ${initialSave.message}`
        : initialSave.status === "unavailable" ? initialSave.message : "Game saves automatically on this device.");
  const persistenceRef = useRef({ session, clockPreset, clock });
  persistenceRef.current = { session, clockPreset, clock };
  const saveNowRef = useRef<() => void>(() => undefined);
  saveNowRef.current = () => {
    const current = persistenceRef.current;
    const result = saveGameToStorage(current.session, current.clockPreset, current.clock);
    const message = result.status === "saved" ? "Game saved on this device."
      : result.status === "cleared" ? "Completed game save cleared."
        : result.message;
    setSaveNotice((previous) => previous === message ? previous : message);
  };
  const activeSession = session.replayIndex === null ? session : closeReplay(session);
  const activePosition = getSessionPosition(activeSession);
  const activeStatus = useMemo(() => getSessionStatus(activeSession), [activeSession]);
  const viewSession = archiveReplay?.session ?? session;
  const position = getSessionPosition(viewSession);
  const status = useMemo(() => getSessionStatus(viewSession), [viewSession]);
  const replay = getReplayState(viewSession);
  const history = getMoveHistory(viewSession);
  const notatedHistory = useMemo(() => formatMoveHistory(viewSession), [viewSession]);
  const boardSquares = orientedBoardSquares(orientation);
  const boardPosition = setupDraft ? { ...position, pieces: setupDraft.pieces, activeColor: setupDraft.activeColor, castlingRights: setupDraft.castlingRights } : position;
  const selected = selectedSquare;
  const legalIntents = selected && !setupDraft ? legalIntentsFrom(position, selected) : [];
  const legalTargets = new Set(legalIntents.map((intent) => formatSquare(intent.to)));
  const timeout = clock.flaggedColor ? getTimeoutOutcome(activePosition, clock.flaggedColor) : null;
  const viewTimeout = archiveReplay ? null : timeout;
  const gameOver = status.kind === "checkmate" || status.kind === "stalemate" || status.kind === "draw" || status.kind === "invalid-position" || viewTimeout !== null;
  const activeGameOver = activeStatus.kind === "checkmate" || activeStatus.kind === "stalemate" || activeStatus.kind === "draw" || activeStatus.kind === "invalid-position" || timeout !== null;
  const replaying = replay !== null;
  const computerTurn = computerOpponentEnabled && archiveReplay === null && session.replayIndex === null
    && setupDraft === null && pendingPromotion === null && !activeGameOver && activePosition.activeColor === "black";
  const archivedGames = archiveInspection.status === "available" ? archiveInspection.games : [];
  const archiveSummary = summarizeCompletedGames(archivedGames);
  const selectedArchivedGame = archiveReplay ? archivedGames.find((game) => game.id === archiveReplay.id) : undefined;
  const positionBookmarks = bookmarkInspection.status === "available" ? bookmarkInspection.bookmarks : [];
  const currentPositionBookmark = archiveReplay && replay
    ? positionBookmarks.find((bookmark) => bookmark.gameId === archiveReplay.id && bookmark.moveIndex === replay.index)
    : undefined;
  const archiveNavigationBlocked = clock.running || setupDraft !== null || pendingPromotion !== null || replaying;

  useEffect(() => {
    if (!clock.running) return;
    const timer = window.setInterval(() => setClock((current) => tickClock(current, Date.now())), 250);
    return () => window.clearInterval(timer);
  }, [clock.running]);

  useEffect(() => {
    if (activeGameOver && clock.running) setClock((current) => pauseClock(current, Date.now()));
  }, [activeGameOver, clock.running]);

  useEffect(() => {
    saveNowRef.current();
  }, [session, clockPreset, clock.running, clock.started, clock.flaggedColor]);

  useEffect(() => {
    if (!clock.running) return;
    const timer = window.setInterval(() => saveNowRef.current(), 1000);
    return () => window.clearInterval(timer);
  }, [clock.running]);

  useEffect(() => {
    const persistOnHide = () => saveNowRef.current();
    window.addEventListener("pagehide", persistOnHide);
    return () => window.removeEventListener("pagehide", persistOnHide);
  }, []);

  useEffect(() => {
    setShareLink("");
  }, [position]);

  useEffect(() => {
    if (!computerTurn) {
      cancelComputerResponse();
      return;
    }
    cancelComputerResponse();
    const expectedSession = session;
    const cancel = scheduleComputerResponse(
      (callback, delay) => window.setTimeout(callback, delay),
      (timer) => window.clearTimeout(timer),
      () => {
        if (computerResponseCancelRef.current === cancel) computerResponseCancelRef.current = () => undefined;
        const current = persistenceRef.current;
        const currentStatus = getSessionStatus(current.session);
        const terminal = currentStatus.kind === "checkmate" || currentStatus.kind === "stalemate"
          || currentStatus.kind === "draw" || currentStatus.kind === "invalid-position";
        if (!isCurrentComputerResponse(expectedSession, current.session, true, terminal, current.clock.flaggedColor !== null)) return;
        const intent = randomLegalMove(getSessionPosition(current.session));
        if (intent) finishMoveRef.current(intent);
      },
    );
    computerResponseCancelRef.current = cancel;
    return () => {
      cancel();
      if (computerResponseCancelRef.current === cancel) computerResponseCancelRef.current = () => undefined;
    };
  }, [computerTurn, session]);

  useEffect(() => {
    if (positionLinkHandled.current) return;
    positionLinkHandled.current = true;
    const incoming = readPositionLink(window.location.hash);
    if (incoming.kind === "none") return;
    if (incoming.kind === "invalid" || incoming.kind === "unsupported") {
      setFenMessage(incoming.message);
      return;
    }
    if (importFen(incoming.fen, "Position loaded from the link. Move history starts from this position.", "Position link cancelled; the current game was not changed.")) {
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}`);
    }
  }, []);

  useEffect(() => {
    const result = completedResult(activeStatus, timeout);
    if (!result) {
      completionEffectSignature.current = null;
      return;
    }
    const pgn = serializeSessionPGN(activeSession, result);
    const signature = `${gameInstanceId}\u0000${result}\u0000${pgn}`;
    if (completionEffectSignature.current === signature) return;
    completionEffectSignature.current = signature;
    let id = archivedCompletionIds.current.get(signature);
    if (!id) {
      id = `${gameInstanceId}-${runtimeId()}`;
      archivedCompletionIds.current.set(signature, id);
    }
    try {
      const entry = createCompletedGameArchiveEntry(activeSession, result, id);
      const written = saveCompletedGameToArchive(entry);
      setArchiveInspection(inspectCompletedGameArchive());
      if (written.status === "saved" || written.status === "duplicate") {
        setPendingArchiveEntry(null);
        setArchiveNotice(written.status === "saved" ? "Completed game saved in the local archive." : "Completed game is already in the local archive.");
      } else {
        setPendingArchiveEntry(entry);
        setArchiveNotice(written.message);
      }
    } catch (error) {
      setArchiveNotice(error instanceof Error ? `Completed game could not be archived: ${error.message}` : "Completed game could not be archived.");
    }
  }, [activeSession, activeStatus, gameInstanceId, timeout]);

  useEffect(() => {
    if (pendingPromotion) {
      promotionDialogRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
      return;
    }
    const returnTo = promotionReturnFocusRef.current;
    if (returnTo) {
      promotionReturnFocusRef.current = null;
      document.querySelector<HTMLButtonElement>(`[data-square="${returnTo}"]`)?.focus();
    }
  }, [pendingPromotion]);

  function finishMove(intent: MoveIntent) {
    cancelComputerResponse();
    const now = Date.now();
    const checkedClock = tickClock(clock, now);
    if (checkedClock.flaggedColor !== null) {
      setClock(checkedClock);
      return;
    }
    const result = playSessionMove(session, intent);
    if (result.kind !== "accepted") return;
    setSession(result.session);
    setClock((current) => switchClockSide(tickClock(current, now), result.session.snapshots[result.session.cursor]!.position.activeColor, now));
    setPendingPromotion(null);
  }
  finishMoveRef.current = finishMove;

  function cancelComputerResponse() {
    const cancel = computerResponseCancelRef.current;
    computerResponseCancelRef.current = () => undefined;
    cancel();
  }

  function toggleComputerOpponent(event: React.ChangeEvent<HTMLInputElement>) {
    cancelComputerResponse();
    setSelectedSquare(null);
    setComputerOpponentEnabled(event.currentTarget.checked);
  }

  function selectSquare(square: Square) {
    if ((gameOver && !replaying) || pendingPromotion || computerTurn) return;
    setKeyboardFocusSquare(square);
    const currentSelected = selected;
    const name = formatSquare(square);
    if (currentSelected && legalTargets.has(name)) {
      if (replaying) return;
      const intent = legalIntents.find((candidate) => formatSquare(candidate.to) === name)!;
      const moving = pieceAt(position, currentSelected);
      if (moving?.kind === "pawn" && (square.rank === 1 || square.rank === 8)) {
        promotionReturnFocusRef.current = formatSquare(square);
        setPendingPromotion({ from: currentSelected, to: square });
      } else {
        finishMove(intent);
      }
      setSelectedSquare(null);
      return;
    }
    const piece = pieceAt(position, square);
    setSelectedSquare(piece?.color === position.activeColor ? square : null);
  }

  function resetGame() {
    cancelComputerResponse();
    setGameInstanceId(runtimeId());
    setSession(createGameSession());
    setSelectedSquare(null);
    setPendingPromotion(null);
    setClock(createChessClock(clockPreset));
    setFenText("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1");
    setFenMessage("");
    setShareLink("");
    setSetupDraft(null);
    setSetupTool(null);
  }

  function startPositionSetup() {
    cancelComputerResponse();
    setSetupDraft(createPositionDraft(position));
    setSetupTool(null);
    setSetupMessage("Choose a piece, then a square. Choose Remove piece to clear a square.");
    setSelectedSquare(null);
  }

  function cancelPositionSetup() {
    setSetupDraft(null);
    setSetupTool(null);
    setSetupMessage("");
  }

  function commitPositionSetup() {
    if (!setupDraft) return;
    const decision = preparePositionSetup(setupDraft, () => window.confirm(POSITION_SETUP_CONFIRMATION));
    if (decision.kind === "cancelled") {
      setSetupMessage("Starting from this position was cancelled; the current game was not changed.");
      return;
    }
    if (decision.kind === "invalid") {
      setSetupMessage(decision.message);
      return;
    }
    cancelComputerResponse();
    setSession(createGameSession(decision.position));
    setGameInstanceId(runtimeId());
    setClock(createChessClock(clockPreset, decision.position.activeColor));
    setFenText(decision.fen);
    setFenMessage("Position setup loaded. Move history starts from this position.");
    setSelectedSquare(null);
    setPendingPromotion(null);
    setSetupDraft(null);
    setSetupTool(null);
    setSetupMessage("");
  }

  function editSetupSquare(square: Square) {
    if (!setupDraft || !setupTool) return;
    setSetupDraft(placeDraftPiece(setupDraft, square, setupTool === "erase" ? null : setupTool));
  }

  function importFen(fen: string, successMessage: string, cancelledMessage: string): boolean {
    const decision = prepareFenImport(
      fen,
      hasFenReplacementProgress(session, clock.started, pendingPromotion !== null),
      () => window.confirm(FEN_REPLACEMENT_CONFIRMATION),
    );
    if (decision.kind === "cancelled") {
      setFenText(fen);
      setFenMessage(cancelledMessage);
      return false;
    }
    if (decision.kind === "invalid") {
      setFenText(fen);
      setFenMessage(decision.message);
      return false;
    }
    cancelComputerResponse();
    setSession(createGameSession(decision.position));
    setGameInstanceId(runtimeId());
    setClock(createChessClock(clockPreset, decision.position.activeColor));
    setSelectedSquare(null);
    setPendingPromotion(null);
    setFenText(fen);
    setShareLink("");
    setFenMessage(successMessage);
    return true;
  }

  function loadFen() {
    importFen(fenText, "Position loaded. Move history starts from this position.", "Position load cancelled; the current game was not changed.");
  }

  async function copyPositionLink() {
    const link = createPositionLink(window.location.href, serializeFEN(position));
    if (!link) {
      setFenMessage("This position is too large to fit in a shareable link.");
      return;
    }
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard access is unavailable.");
      await navigator.clipboard.writeText(link);
      setShareLink("");
      setFenMessage("Position link copied to the clipboard.");
    } catch {
      setShareLink(link);
      setFenMessage("Clipboard access was unavailable. Select and copy the link below.");
    }
  }

  function retryArchiveSave() {
    if (!pendingArchiveEntry) return;
    const result = saveCompletedGameToArchive(pendingArchiveEntry);
    setArchiveInspection(inspectCompletedGameArchive());
    if (result.status === "saved" || result.status === "duplicate") {
      setPendingArchiveEntry(null);
      setArchiveNotice(result.status === "saved" ? "Completed game saved in the local archive." : "Completed game is already in the local archive.");
    } else setArchiveNotice(result.message);
  }

  function deleteArchivedGame(id: string) {
    if (!window.confirm("Delete this archived game? This cannot be undone.")) return;
    const result = deleteCompletedGameFromArchive(id);
    setArchiveInspection(inspectCompletedGameArchive());
    if (result.status === "deleted") {
      if (archiveReplay?.id === id) setArchiveReplay(null);
      setArchiveNotice("Archived game deleted.");
    } else if (result.status === "not-found") setArchiveNotice("That archived game is no longer available.");
    else if (result.status === "preserved" || result.status === "unavailable") setArchiveNotice(result.message);
  }

  function toggleCurrentPositionBookmark() {
    if (!archiveReplay || !replay) return;
    if (bookmarkInspection.status !== "available") {
      setArchiveNotice(`Bookmark not changed. ${bookmarkInspection.message}`);
      return;
    }
    const bookmark = { gameId: archiveReplay.id, moveIndex: replay.index };
    const result = currentPositionBookmark
      ? deletePositionBookmark(bookmark)
      : savePositionBookmark(bookmark.gameId, bookmark.moveIndex);
    setBookmarkInspection(inspectPositionBookmarks());
    if (result.status === "deleted") setArchiveNotice("Position bookmark removed.");
    else if (result.status === "saved") setArchiveNotice("Position bookmarked in this browser.");
    else if (result.status === "duplicate") setArchiveNotice("This position is already bookmarked.");
    else if (result.status === "not-found") setArchiveNotice("Bookmark was already removed.");
    else if ("message" in result) setArchiveNotice(result.message);
  }

  function openPositionBookmark(bookmark: PositionBookmark) {
    const bookmarkedSession = resolvePositionBookmark(bookmark, archivedGames);
    if (!bookmarkedSession) {
      setArchiveNotice("This saved position is unavailable because its archived game or move no longer exists.");
      return;
    }
    cancelComputerResponse();
    setSelectedSquare(null);
    setArchiveReplay({ id: bookmark.gameId, session: bookmarkedSession });
    setArchivePanelOpen(true);
    setArchiveNotice(`Opened bookmark: ${describeBookmarkedPosition(bookmark.moveIndex)}.`);
  }

  function removePositionBookmark(bookmark: PositionBookmark) {
    const result = deletePositionBookmark(bookmark);
    setBookmarkInspection(inspectPositionBookmarks());
    if (result.status === "deleted") setArchiveNotice("Position bookmark removed.");
    else if (result.status === "not-found") setArchiveNotice("Bookmark was already removed.");
    else if ("message" in result) setArchiveNotice(result.message);
  }

  function downloadArchiveBackup() {
    if (archiveInspection.status !== "available") {
      setArchiveNotice("The local archive is unavailable; no backup was created.");
      return;
    }
    try {
      const serialized = serializeCompletedArchiveBackup(archiveInspection.games);
      const url = URL.createObjectURL(new Blob([serialized], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `chess-v2-completed-games-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
      setArchiveNotice("Completed-game backup downloaded.");
    } catch (error) {
      setArchiveNotice(error instanceof Error ? `Backup could not be created: ${error.message}` : "Backup could not be created.");
    }
  }

  async function restoreArchiveBackup(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    if (file.size > COMPLETED_ARCHIVE_MAX_BYTES) {
      setArchiveNotice("Backup file exceeds the 2 MiB limit and was not read.");
      return;
    }
    let serialized: string;
    try { serialized = await file.text(); }
    catch {
      setArchiveNotice("Backup file could not be read.");
      return;
    }
    const backup = inspectCompletedArchiveBackup(serialized);
    if (backup.status !== "valid") {
      setArchiveNotice(`Backup rejected: ${backup.message}`);
      return;
    }
    const current = inspectCompletedGameArchive();
    setArchiveInspection(current);
    if (current.status !== "available") {
      setArchiveNotice(`Restore stopped; the current archive was left untouched. ${current.message}`);
      return;
    }
    const existingIds = new Set(current.games.map((game) => game.id));
    const importedCount = backup.games.filter((game) => !existingIds.has(game.id)).length;
    const skippedCount = backup.games.length - importedCount;
    const confirmed = window.confirm(
      `Restore ${importedCount} new game${importedCount === 1 ? "" : "s"} from ${file.name}? `
      + `${skippedCount} game${skippedCount === 1 ? "" : "s"} with existing IDs will be skipped. `
      + "Existing games will be kept; this backup will be added to the local archive.",
    );
    if (!confirmed) {
      setArchiveNotice("Backup restore cancelled; the local archive was not changed.");
      return;
    }
    const result = restoreCompletedArchiveBackup(serialized);
    setArchiveInspection(inspectCompletedGameArchive());
    if (result.status === "restored") {
      setArchiveNotice(`Backup restored: ${result.imported} added, ${result.skipped} duplicate${result.skipped === 1 ? "" : "s"} skipped.`);
    } else setArchiveNotice(`Backup restore failed; existing games were preserved. ${result.message}`);
  }

  function cancelPromotion() {
    if (pendingPromotion) promotionReturnFocusRef.current = formatSquare(pendingPromotion.from);
    setPendingPromotion(null);
  }

  function handlePromotionKeyDown(event: React.KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      cancelPromotion();
      return;
    }
    if (event.key !== "Tab") return;
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not([disabled])"));
    const first = buttons[0];
    const last = buttons.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  }

  function exportPgn() {
    let result: PGNResult = "*";
    if (archiveReplay) result = selectedArchivedGame?.result ?? "*";
    else if (viewTimeout) result = viewTimeout.kind === "draw" ? "1/2-1/2" : viewTimeout.winner === "white" ? "1-0" : "0-1";
    else if (status.kind === "checkmate") result = status.winner === "white" ? "1-0" : "0-1";
    else if (status.kind === "draw" || status.kind === "stalemate") result = "1/2-1/2";
    setPgnText(serializeSessionPGN(archiveReplay ? viewSession : session, result));
    setPgnPreview(null);
    setPgnMessage(archiveReplay ? "Archived game exported as PGN." : "Current session exported as PGN.");
  }

  function previewPgn() {
    try {
      setPgnPreview(parsePGN(pgnText));
      setPgnMessage("PGN imported for preview; the active board was not changed.");
    } catch (error) {
      setPgnPreview(null);
      setPgnMessage(error instanceof Error ? `PGN import failed: ${error.message}` : "PGN import failed.");
    }
  }

  function moveReplay(target: ReturnType<typeof stepReplay>) {
    if (target) {
      if (archiveReplay) setArchiveReplay({ ...archiveReplay, session: target });
      else setSession(target);
      setSelectedSquare(null);
    }
  }

  function seekHistory(index: number) {
    if (!replaying && !archiveReplay) setClock(pauseClock(clock, Date.now()));
    const base = replaying ? viewSession : openReplay(viewSession);
    moveReplay(seekReplay(base, index));
  }

  const turnLabel = (setupDraft?.activeColor ?? position.activeColor) === "white" ? "White to move" : "Black to move";
  const checkmateCelebration = archiveReplay === null && !replaying && status.kind === "checkmate";
  const resultDetail = status.kind === "checkmate" ? label(status.winner) : status.kind === "draw" ? status.reason.replaceAll("-", " ") : undefined;
  const outcomeLabel = setupDraft ? "Temporary position draft" : selectedArchivedGame
    ? `Archived game · ${completedGameResultLabel(selectedArchivedGame.result)}` : viewTimeout
    ? viewTimeout.kind === "win" ? `Flag fall — ${label(viewTimeout.winner)} wins` : "Flag fall — draw, no mating material"
    : replay ? (replay.index < 0 ? "Replay · before first move" : `Replay · move ${replay.index + 1} of ${replay.totalMoves}`)
      : gameOver ? statusText(status.kind, resultDetail) : computerTurn ? "Computer thinking" : turnLabel;

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="wordmark" href={import.meta.env.BASE_URL} aria-label="Chess home">CHESS<span> / 02</span></a>
        <span className="edition">LOCAL GAME · V2</span>
      </header>

      <section className="game-layout" aria-labelledby="game-title">
        <div className="game-info">
          <p className="eyebrow">A NEW FOUNDATION, NOW IN PLAY</p>
          <h1 id="game-title">Your move.</h1>
          <p className="lede">Play locally with another person, or switch on the random-move computer. Choose a piece, then a highlighted square.</p>
          <div className={`turn-card${checkmateCelebration ? " checkmate-celebration" : ""}`} aria-live="polite" aria-atomic="true">
            <span className={`turn-indicator ${checkmateCelebration && status.kind === "checkmate" ? status.winner : setupDraft?.activeColor ?? position.activeColor}`} aria-hidden="true" />
            <div><strong>{checkmateCelebration ? "Checkmate!" : outcomeLabel}</strong><span>{checkmateCelebration && status.kind === "checkmate" ? `${label(status.winner)} wins. Well played!` : computerTurn ? "Black is choosing a random legal move." : setupDraft ? `${turnLabel} in draft. The active game remains unchanged.` : viewTimeout ? viewTimeout.kind === "win" ? `${label(viewTimeout.winner)} has mating material.` : "The opponent cannot checkmate." : status.kind === "check" ? "The king is under attack." : status.kind === "active" ? "Both sides are ready." : "Game status"}</span></div>
          </div>
          <section className="clock-panel" aria-label="Chess clock">
            <div className="clock-heading"><h2>Chess clock</h2><label htmlFor="clock-preset">Time control</label></div>
            {archiveReplay && <p className="archive-clock-note">Archive replay is read-only; the live game clock is paused.</p>}
            <select id="clock-preset" value={clockPreset} disabled={session.cursor > 0 || clock.started || replaying || setupDraft !== null || archiveReplay !== null}
              onChange={(event) => {
                const preset = event.target.value as ClockPresetId;
                setClockPreset(preset);
                setClock(createChessClock(preset, position.activeColor));
              }}>
              {Object.entries(CHESS_CLOCK_PRESETS).map(([id, preset]) => <option key={id} value={id}>{preset.label}</option>)}
            </select>
            <div className="clock-readouts" aria-live="off">
              <div className={clock.activeColor === "white" ? "clock-active" : ""}><span>White</span><strong aria-label={`White ${formatClockTime(clock.whiteMilliseconds)} remaining`}>{formatClockTime(clock.whiteMilliseconds)}</strong></div>
              <div className={clock.activeColor === "black" ? "clock-active" : ""}><span>Black</span><strong aria-label={`Black ${formatClockTime(clock.blackMilliseconds)} remaining`}>{formatClockTime(clock.blackMilliseconds)}</strong></div>
            </div>
            <button className="clock-toggle" type="button" disabled={replaying || setupDraft !== null || archiveReplay !== null || clock.flaggedColor !== null || (activeGameOver && !timeout)}
              onClick={() => setClock((current) => current.running ? pauseClock(current, Date.now()) : startClock(current, Date.now()))}>
              {clock.running ? "Pause clock" : clock.started ? "Resume clock" : "Start clock"}
            </button>
            {viewTimeout && <p className="clock-result" role="status">{outcomeLabel}</p>}
          </section>
          <section className="archive-panel" aria-labelledby="archive-title">
            <button id="archive-title" className="archive-toggle" type="button" aria-expanded={archivePanelOpen}
              onClick={() => setArchivePanelOpen((open) => !open)}>
              Completed games ({archivedGames.length})
            </button>
            {archiveNotice && <p className="archive-status" role="status" aria-live="polite">{archiveNotice}</p>}
            {archivePanelOpen && <div className="archive-content">
              <p className="archive-note">Stored only in this browser. Archived games open in read-only replay; bookmarks refer to a game and replay position.</p>
              <div className="archive-backup-actions">
                <button type="button" onClick={downloadArchiveBackup} disabled={archiveInspection.status !== "available"}>Download backup</button>
                <button type="button" onClick={() => archiveBackupInputRef.current?.click()} disabled={archiveInspection.status !== "available"}>Restore backup</button>
                <input ref={archiveBackupInputRef} className="sr-only" type="file" accept=".json,application/json" aria-label="Choose a completed-game backup file" tabIndex={-1} onChange={restoreArchiveBackup} />
              </div>
              <p className="archive-format-note">JSON format: {"2d-chess-completed-games"} v1, up to 2 MiB. Restore validates the full file, adds new IDs, and skips duplicates.</p>
              {archiveInspection.status !== "available" && <p className="archive-error" role="alert">{archiveInspection.message}</p>}
              {bookmarkInspection.status !== "available" && <p className="archive-error" role="alert">{bookmarkInspection.message}</p>}
              {pendingArchiveEntry && <button type="button" className="archive-retry" onClick={retryArchiveSave}>Retry saving completed game</button>}
              {archiveInspection.status === "available" && <section className="archive-summary" aria-labelledby="archive-summary-title">
                <h3 id="archive-summary-title">History summary</h3>
                <p>{archiveSummary.totalGames} completed {archiveSummary.totalGames === 1 ? "game" : "games"}</p>
                <table>
                  <caption>Win, draw, loss counts by side</caption>
                  <thead><tr><th scope="col">Side</th><th scope="col">W</th><th scope="col">D</th><th scope="col">L</th></tr></thead>
                  <tbody>
                    <tr><th scope="row">White</th><td>{archiveSummary.white.wins}</td><td>{archiveSummary.white.draws}</td><td>{archiveSummary.white.losses}</td></tr>
                    <tr><th scope="row">Black</th><td>{archiveSummary.black.wins}</td><td>{archiveSummary.black.draws}</td><td>{archiveSummary.black.losses}</td></tr>
                  </tbody>
                </table>
                {archiveSummary.recentGames.length > 0 && <ol className="archive-recent" aria-label="Five most recent archived games">
                  {archiveSummary.recentGames.map((game) => <li key={game.id}>{completedGameLabel(game)}</li>)}
                </ol>}
              </section>}
              {archiveInspection.status === "available" && archivedGames.length === 0
                ? <p className="archive-empty">No completed games saved yet.</p>
                : <ul className="archive-list">{archivedGames.map((game) => <li key={game.id}>
                  <button type="button" className="archive-open" aria-current={archiveReplay?.id === game.id ? "true" : undefined}
                    disabled={archiveNavigationBlocked}
                    onClick={() => { cancelComputerResponse(); setSelectedSquare(null); setArchiveReplay({ id: game.id, session: openReplay(game.session) }); }}>
                    {completedGameLabel(game)}
                  </button>
                  <button type="button" className="archive-delete" aria-label={`Delete ${completedGameLabel(game)}`} onClick={() => deleteArchivedGame(game.id)}>Delete</button>
                </li>)}</ul>}
              <section className="bookmark-list-panel" aria-labelledby="position-bookmarks-title">
                <h3 id="position-bookmarks-title">Position bookmarks</h3>
                {bookmarkInspection.status === "available" && positionBookmarks.length === 0
                  ? <p className="bookmark-empty">No bookmarks yet. Open an archived game replay and bookmark a position.</p>
                  : <ul className="archive-list">{positionBookmarks.map((bookmark) => {
                    const game = archivedGames.find((candidate) => candidate.id === bookmark.gameId);
                    const resolved = game !== undefined && bookmark.moveIndex < game.session.cursor;
                    const description = describeBookmarkedPosition(bookmark.moveIndex);
                    const labelText = resolved && game
                      ? `${completedGameLabel(game)} · ${description}`
                      : game
                        ? `Unavailable position in ${completedGameLabel(game)} · ${description}`
                        : archiveInspection.status === "available"
                          ? `Missing archived game (${bookmark.gameId.slice(0, 8)}) · ${description}`
                          : `Cannot verify archived game (${bookmark.gameId.slice(0, 8)}) · ${description}`;
                    return <li key={JSON.stringify([bookmark.gameId, bookmark.moveIndex])}>
                      <button type="button" className="archive-open" aria-current={archiveReplay?.id === bookmark.gameId && replay?.index === bookmark.moveIndex ? "true" : undefined}
                        disabled={!resolved || archiveNavigationBlocked} onClick={() => openPositionBookmark(bookmark)}>{labelText}</button>
                      <button type="button" className="archive-delete" aria-label={`Remove bookmark: ${labelText}`} onClick={() => removePositionBookmark(bookmark)}>Remove</button>
                    </li>;
                  })}</ul>}
              </section>
            </div>}
          </section>
          <section className="opponent-panel" aria-labelledby="opponent-title">
            <h2 id="opponent-title">Local opponent</h2>
            <label><input type="checkbox" checked={computerOpponentEnabled}
              disabled={replaying || archiveReplay !== null || setupDraft !== null || activeGameOver}
              onChange={toggleComputerOpponent} /> Play against the random-move computer as White</label>
            <p>Black selects a random legal move. This is a simple opponent, not a strength-calibrated engine.</p>
          </section>
          <div className="session-actions">
            <button className="reset-button" type="button" onClick={resetGame} disabled={setupDraft !== null || replaying}>New game</button>
            <button type="button" onClick={startPositionSetup} disabled={setupDraft !== null || replaying || clock.running || pendingPromotion !== null}>Set up position</button>
            <button type="button" className="orientation-toggle" aria-pressed={orientation === "black"}
              onClick={() => setOrientation((current) => current === "white" ? "black" : "white")}>Flip board</button>
            <button type="button" onClick={() => {
              cancelComputerResponse();
              const next = undoSession(session);
              setSession(next);
              setClock(alignClockSide(pauseClock(clock, Date.now()), getSessionPosition(next).activeColor));
              setSelectedSquare(null);
            }} disabled={replaying || setupDraft !== null || session.cursor === 0}>Undo</button>
            <button type="button" onClick={() => {
              cancelComputerResponse();
              const next = redoSession(session);
              setSession(next);
              setClock(alignClockSide(pauseClock(clock, Date.now()), getSessionPosition(next).activeColor));
              setSelectedSquare(null);
            }} disabled={replaying || setupDraft !== null || session.cursor >= session.snapshots.length - 1}>Redo</button>
          </div>
          {setupDraft && <section className="setup-panel" aria-labelledby="setup-title">
            <h2 id="setup-title">Position setup</h2>
            <p id="setup-help">Draft only: choose a piece, then select a square. Select Remove piece to clear a square. Your current game remains unchanged until you confirm.</p>
            <div className="setup-palette" role="group" aria-label="Choose a piece to place">
              {POSITION_SETUP_PIECES.map((piece) => {
                const key = `${piece.color}-${piece.kind}`;
                return <button key={key} type="button" aria-pressed={setupTool !== "erase" && setupTool?.color === piece.color && setupTool?.kind === piece.kind}
                  aria-label={`Place ${piece.color} ${piece.kind}`} onClick={() => setSetupTool(piece)}>{GLYPHS[key]}</button>;
              })}
              <button type="button" aria-pressed={setupTool === "erase"} onClick={() => setSetupTool("erase")}>Remove piece</button>
            </div>
            <label htmlFor="setup-active-color">Side to move</label>
            <select id="setup-active-color" value={setupDraft.activeColor}
              onChange={(event) => setSetupDraft(setDraftActiveColor(setupDraft, event.target.value as "white" | "black"))}>
              <option value="white">White</option><option value="black">Black</option>
            </select>
            <fieldset><legend>Castling rights</legend>
              {(["white-king-side", "white-queen-side", "black-king-side", "black-queen-side"] as const).map((right) => (
                <label key={right}><input type="checkbox" checked={setupDraft.castlingRights.includes(right)}
                  onChange={(event) => setSetupDraft(setDraftCastlingRight(setupDraft, right, event.target.checked))} />{right.replaceAll("-", " ")}</label>
              ))}
            </fieldset>
            <p className="setup-note">Checks basic structure and castling metadata only; this is not a full legality analysis. En-passant state starts empty.</p>
            <div className="setup-actions">
              <button type="button" onClick={commitPositionSetup}>Start from this position</button>
              <button type="button" onClick={cancelPositionSetup}>Cancel</button>
            </div>
            <p className="setup-message" role="status" aria-live="polite">{setupMessage}</p>
          </section>}
          <p className="save-status" role="status" aria-live="polite">{saveNotice}</p>
          {!replaying ? <button className="replay-toggle" type="button" onClick={() => { cancelComputerResponse(); setSelectedSquare(null); setClock(pauseClock(clock, Date.now())); setSession(openReplay(session)); }} disabled={history.length === 0 || setupDraft !== null}>Review moves</button> : <div className="replay-controls" aria-label="Replay controls">
            <button type="button" aria-label="Replay from start" onClick={() => moveReplay(firstReplayPosition(viewSession))} disabled={replay.atStart}>|◀</button>
            <button type="button" aria-label="Previous replay move" onClick={() => moveReplay(stepReplay(viewSession, "previous"))} disabled={replay.atStart}>◀</button>
            <span aria-live="polite">{replay.index < 0 ? "Start" : `${replay.index + 1} / ${replay.totalMoves}`}</span>
            <button type="button" aria-label="Next replay move" onClick={() => moveReplay(stepReplay(viewSession, "next"))} disabled={replay.atEnd}>▶</button>
            <button type="button" aria-label="Replay to end" onClick={() => moveReplay(lastReplayPosition(viewSession))} disabled={replay.atEnd}>▶|</button>
            <button type="button" onClick={() => { if (archiveReplay) setArchiveReplay(null); else setSession(closeReplay(session)); setSelectedSquare(null); }}>{archiveReplay ? "Exit archive replay" : "Exit review"}</button>
            {archiveReplay && <button type="button" className="bookmark-current" aria-pressed={currentPositionBookmark !== undefined}
              disabled={bookmarkInspection.status !== "available"} onClick={toggleCurrentPositionBookmark}>
              {currentPositionBookmark ? "Remove bookmark" : "Bookmark current position"}
            </button>}
            <span className="replay-hint-note" role="note">Select a piece to see legal-move hints. Moves cannot be played in review.</span>
          </div>}
          <p className="keyboard-hint">Keyboard and touch: focus a square and press Enter or Space.</p>
          <section className="fen-panel" aria-labelledby="fen-title">
            <h2 id="fen-title">Position notation</h2>
            <label htmlFor="fen-input">FEN (six fields)</label>
            <textarea id="fen-input" rows={3} spellCheck={false} value={fenText} onChange={(event) => setFenText(event.target.value)} />
            <div className="fen-actions">
              <button type="button" onClick={() => { setFenText(serializeFEN(position)); setFenMessage("Current position exported to the field."); }}>Show current FEN</button>
              <button type="button" disabled={replaying || setupDraft !== null} onClick={loadFen}>Load position</button>
              <button type="button" disabled={setupDraft !== null} onClick={copyPositionLink}>Copy position link</button>
            </div>
            {shareLink && <label className="share-link-label" htmlFor="share-link-fallback">Shareable position link
              <input id="share-link-fallback" className="share-link-fallback" type="url" readOnly value={shareLink} onFocus={(event) => event.currentTarget.select()} />
            </label>}
            <p className="fen-message" role="status" aria-live="polite">{fenMessage}</p>
          </section>
          <section className="pgn-panel" aria-labelledby="pgn-title">
            <h2 id="pgn-title">Portable game notation</h2>
            <label htmlFor="pgn-input">PGN</label>
            <textarea id="pgn-input" rows={4} spellCheck={false} value={pgnText} onChange={(event) => setPgnText(event.target.value)} />
            <div className="pgn-actions">
              <button type="button" onClick={exportPgn}>Export PGN</button>
              <button type="button" onClick={previewPgn}>Preview import</button>
            </div>
            <p className="pgn-message" role="status" aria-live="polite">{pgnMessage}</p>
            {pgnPreview && <div className="pgn-preview" aria-label="Imported PGN preview">
              <strong>{pgnPreview.headers.Event ?? "Imported game"}</strong>
              <ol>{pgnPreview.moves.map((move, index) => <li key={`${move}-${index}`}>{move}</li>)}</ol>
              <span>Result: {pgnPreview.result}</span>
            </div>}
          </section>
          {history.length > 0 && <ol className="move-history" aria-label="Move history">
            {notatedHistory.map(({ move, index, label: notation }) => <li key={`${formatSquare(move.from)}-${formatSquare(move.to)}-${index}`}>
            <button type="button" disabled={setupDraft !== null} aria-current={replay?.index === index ? "step" : undefined}
                onClick={() => seekHistory(index)}>{notation}</button>
            </li>)}
          </ol>}
        </div>

        <div className="board-column">
          <div className="board-frame">
            <div className={`board${checkmateCelebration ? " checkmate-finished" : ""}`} role="group" aria-label={`Chessboard, ${orientation} at bottom${checkmateCelebration ? ", game over by checkmate" : ""}`} aria-disabled={checkmateCelebration || undefined}>
              {boardSquares.map((square, index) => {
                const row = Math.floor(index / 8);
                const col = index % 8;
                const name = formatSquare(square);
                const piece = setupDraft ? pieceAtDraft(setupDraft, square) : pieceAt(position, square);
                const isLight = ("abcdefgh".indexOf(square.file) + square.rank) % 2 === 0;
                const isSelected = selectedSquare !== null && formatSquare(selectedSquare) === name;
                const isTarget = legalTargets.has(name);
                const contents = piece ? GLYPHS[`${piece.color}-${piece.kind}`] : "";
                const accessiblePiece = piece ? `${piece.color} ${piece.kind}` : "empty";
                return <button
                  key={name}
                  type="button"
                  data-square={name}
                  tabIndex={formatSquare(keyboardFocusSquare) === name ? 0 : -1}
                  className={`square ${isLight ? "light" : "dark"}${isSelected ? " selected" : ""}${isTarget ? " target" : ""}`}
                  aria-label={`${name}, ${accessiblePiece}${setupDraft ? ", position setup square" : ""}${isSelected ? ", selected" : ""}${isTarget ? (replaying ? ", legal move hint" : ", legal destination") : ""}`}
                  aria-describedby={setupDraft ? "setup-help" : undefined}
                  aria-disabled={computerTurn || undefined}
                  aria-pressed={isSelected}
                  onKeyDown={(event) => {
                    if (event.key === "Escape" && selectedSquare) {
                      event.preventDefault();
                      setSelectedSquare(null);
                      return;
                    }
                    const destination = arrowKeySquare(square, event.key, orientation);
                    if (destination) {
                      event.preventDefault();
                      const targetName = formatSquare(destination);
                      setKeyboardFocusSquare(destination);
                      event.currentTarget.closest(".board")?.querySelector<HTMLButtonElement>(`[data-square="${targetName}"]`)?.focus();
                    }
                  }}
                  onClick={() => setupDraft ? editSetupSquare(square) : selectSquare(square)}
                  disabled={pendingPromotion !== null || (!setupDraft && gameOver && !replaying)}
                >
                  {col === 0 && <span className="rank-coordinate" aria-hidden="true">{square.rank}</span>}
                  {row === 7 && <span className="file-coordinate" aria-hidden="true">{square.file}</span>}
                  {contents && <span className={`piece ${piece!.color}`} aria-hidden="true">{contents}</span>}
                </button>;
              })}
            </div>
            {checkmateCelebration && status.kind === "checkmate" && <div className="board-checkmate-overlay" aria-hidden="true"><strong>Checkmate!</strong><span>{label(status.winner)} wins · Well played!</span></div>}
          </div>
          <p className="sr-only" role="status" aria-live="polite">{selectedSquare && pieceAt(position, selectedSquare)
            ? `${label(pieceAt(position, selectedSquare)!.color)} ${label(pieceAt(position, selectedSquare)!.kind)} on ${formatSquare(selectedSquare)} selected. ${replaying ? "Legal-move hints" : "Legal destinations"}: ${Array.from(legalTargets).join(", ") || "none"}. ${replaying ? "Review is read-only. " : ""}Press Escape to clear selection.`
            : ""}</p>
          <div className="board-caption"><span>{orientation === "white" ? "White at bottom" : "Black at bottom"}</span><span>{setupDraft ? "Temporary position draft" : position.fullmoveNumber === 1 && position.activeColor === "white" ? "Ready to begin" : `Move ${position.fullmoveNumber}`}</span></div>
        </div>
      </section>

      {pendingPromotion && <div className="promotion-backdrop">
        <section ref={promotionDialogRef} className="promotion-dialog" role="dialog" aria-modal="true" aria-labelledby="promotion-title" onKeyDown={handlePromotionKeyDown}>
          <h2 id="promotion-title">Choose a promotion</h2>
          <p>Promote your pawn to:</p>
          <div className="promotion-options">
            {PROMOTION_OPTIONS.map((promotion) => <button key={promotion} type="button" onClick={() => finishMove({ ...pendingPromotion, promotion })}>
              <span aria-hidden="true">{GLYPHS[`${position.activeColor}-${promotion}`]}</span>{label(promotion)}
            </button>)}
          </div>
          <button className="cancel-promotion" type="button" onClick={cancelPromotion}>Cancel</button>
        </section>
      </div>}
      <footer><span>Local-first by design</span><span>Rules, sessions, and outcomes from chess-core</span></footer>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode><App /></React.StrictMode>,
);
