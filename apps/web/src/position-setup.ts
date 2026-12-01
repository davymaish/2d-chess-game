import { createPosition, serializeFEN } from "@2d-chess/chess-core";
import type { CastlingRight, Color, PieceOnSquare, Position } from "@2d-chess/chess-core";
import { formatSquare } from "@2d-chess/chess-core";
import { prepareFenImport } from "./fen-import.js";

export const POSITION_SETUP_CONFIRMATION = "Start a new game from this draft, replacing the current position, move history, and clock state?";

export interface PositionDraft {
  readonly pieces: readonly PieceOnSquare[];
  readonly activeColor: Color;
  readonly castlingRights: readonly CastlingRight[];
}

export type PositionDraftValidation =
  | { readonly ok: true; readonly position: Position; readonly fen: string }
  | { readonly ok: false; readonly message: string };

export type PositionSetupDecision =
  | { readonly kind: "ready"; readonly position: Position; readonly fen: string }
  | { readonly kind: "cancelled" }
  | { readonly kind: "invalid"; readonly message: string };

export function createPositionDraft(position: Position): PositionDraft {
  return {
    pieces: position.pieces.map(({ square, piece }) => ({
      square: { ...square },
      piece: { ...piece },
    })),
    activeColor: position.activeColor,
    castlingRights: [...position.castlingRights],
  };
}

export function placeDraftPiece(
  draft: PositionDraft,
  square: PieceOnSquare["square"],
  piece: PieceOnSquare["piece"] | null,
): PositionDraft {
  const name = formatSquare(square);
  const pieces = draft.pieces.filter((entry) => formatSquare(entry.square) !== name);
  if (piece) pieces.push({ square: { ...square }, piece: { ...piece } });
  return { ...draft, pieces };
}

export function setDraftActiveColor(draft: PositionDraft, activeColor: Color): PositionDraft {
  return { ...draft, activeColor };
}

export function setDraftCastlingRight(
  draft: PositionDraft,
  right: CastlingRight,
  enabled: boolean,
): PositionDraft {
  const castlingRights = enabled
    ? [...draft.castlingRights, ...(draft.castlingRights.includes(right) ? [] : [right])]
    : draft.castlingRights.filter((candidate) => candidate !== right);
  return { ...draft, castlingRights };
}

export function validatePositionDraft(draft: PositionDraft): PositionDraftValidation {
  const result = createPosition({
    pieces: draft.pieces,
    activeColor: draft.activeColor,
    castlingRights: draft.castlingRights,
    enPassantTarget: null,
    halfmoveClock: 0,
    fullmoveNumber: 1,
  });
  if (!result.ok) return { ok: false, message: result.errors.map(({ message }) => message).join(" ") };
  try {
    return { ok: true, position: result.position, fen: serializeFEN(result.position) };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "This position's castling rights or metadata do not match its pieces.",
    };
  }
}

export function preparePositionSetup(
  draft: PositionDraft,
  confirmReplacement: () => boolean,
): PositionSetupDecision {
  const validation = validatePositionDraft(draft);
  if (!validation.ok) return { kind: "invalid", message: validation.message };
  const decision = prepareFenImport(validation.fen, true, confirmReplacement);
  if (decision.kind !== "ready") return decision;
  return { kind: "ready", position: decision.position, fen: validation.fen };
}

export function pieceAtDraft(draft: PositionDraft, square: PieceOnSquare["square"]): PieceOnSquare["piece"] | null {
  const name = formatSquare(square);
  return draft.pieces.find((entry) => formatSquare(entry.square) === name)?.piece ?? null;
}

export const POSITION_SETUP_PIECES: readonly PieceOnSquare["piece"][] = [
  ...(["white", "black"] as const).flatMap((color) =>
    (["king", "queen", "rook", "bishop", "knight", "pawn"] as const).map((kind) => ({ color, kind }))),
];
