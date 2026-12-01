import { describe, expect, it, vi } from "vitest";
import { parseFEN, parseSquare, serializeFEN } from "@2d-chess/chess-core";
import { createChessClock } from "./clock.js";
import { GAME_SAVE_STORAGE_KEY, saveGameToStorage } from "./persistence.js";
import { createGameSession, getSessionPosition, playSessionMove } from "./session.js";
import type { StorageLike } from "./persistence.js";
import {
  createPositionDraft,
  pieceAtDraft,
  placeDraftPiece,
  preparePositionSetup,
  setDraftActiveColor,
  setDraftCastlingRight,
  validatePositionDraft,
} from "./position-setup.js";

const square = (name: string) => parseSquare(name)!;
const sparsePosition = () => parseFEN("4k3/8/8/8/8/8/8/4K3 w - - 0 1");

class MemoryStorage implements StorageLike {
  readonly values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}

describe("temporary position setup", () => {
  it("allows incomplete intermediate drafts and enforces kings and pawn ranks at validation", () => {
    const original = createPositionDraft(sparsePosition());
    const missingKing = placeDraftPiece(original, square("e1"), null);
    expect(validatePositionDraft(missingKing)).toMatchObject({ ok: false, message: expect.stringMatching(/exactly one white king/i) });
    expect(validatePositionDraft(original).ok).toBe(true);

    const backRankPawn = placeDraftPiece(original, square("a1"), { color: "white", kind: "pawn" });
    expect(validatePositionDraft(backRankPawn)).toMatchObject({ ok: false, message: expect.stringMatching(/pawns cannot occupy the first or eighth rank/i) });
  });

  it("places, replaces, removes and configures draft pieces without mutating the source", () => {
    const original = createPositionDraft(sparsePosition());
    const edited = placeDraftPiece(original, square("d4"), { color: "black", kind: "knight" });
    const replaced = placeDraftPiece(edited, square("d4"), { color: "white", kind: "queen" });
    const removed = placeDraftPiece(replaced, square("d4"), null);
    expect(pieceAtDraft(original, square("d4"))).toBeNull();
    expect(pieceAtDraft(edited, square("d4"))).toEqual({ color: "black", kind: "knight" });
    expect(pieceAtDraft(replaced, square("d4"))).toEqual({ color: "white", kind: "queen" });
    expect(pieceAtDraft(removed, square("d4"))).toBeNull();

    const configured = setDraftCastlingRight(setDraftActiveColor(original, "black"), "white-king-side", true);
    expect(configured.activeColor).toBe("black");
    expect(configured.castlingRights).toContain("white-king-side");
    expect(original.castlingRights).toEqual([]);
  });

  it("reports actionable errors for castling rights incompatible with the pieces", () => {
    const starting = createPositionDraft(parseFEN("4k3/8/8/8/8/8/8/4K2R w K - 0 1"));
    const noRook = placeDraftPiece(starting, square("h1"), null);
    const validation = validatePositionDraft(noRook);
    expect(validation.ok).toBe(false);
    if (!validation.ok) expect(validation.message).toMatch(/inconsistent castling right/i);
  });

  it("requires confirmation and leaves the current session unchanged when declined", () => {
    const played = playSessionMove(createGameSession(), { from: square("e2"), to: square("e4") });
    expect(played.kind).toBe("accepted");
    if (played.kind !== "accepted") throw new Error("Expected opening move to be accepted.");
    const activeSession = played.session;
    const before = JSON.stringify(activeSession);
    const storage = new MemoryStorage();
    saveGameToStorage(activeSession, "blitz-5-0", createChessClock(), storage, 0);
    const savedBefore = storage.getItem(GAME_SAVE_STORAGE_KEY);
    const confirm = vi.fn(() => false);
    const result = preparePositionSetup(createPositionDraft(sparsePosition()), confirm);

    expect(result).toEqual({ kind: "cancelled" });
    expect(confirm).toHaveBeenCalledOnce();
    expect(JSON.stringify(activeSession)).toBe(before);
    expect(storage.getItem(GAME_SAVE_STORAGE_KEY)).toBe(savedBefore);
    expect(serializeFEN(getSessionPosition(activeSession))).toContain(" b KQkq e3 ");
  });

  it("commits the validated draft as a new session root only after confirmation", () => {
    const draft = setDraftActiveColor(createPositionDraft(sparsePosition()), "black");
    const declined = preparePositionSetup(draft, () => false);
    expect(declined.kind).toBe("cancelled");

    const accepted = preparePositionSetup(draft, () => true);
    expect(accepted.kind).toBe("ready");
    if (accepted.kind !== "ready") throw new Error("Expected a confirmed draft.");
    expect(accepted.position.activeColor).toBe("black");
    expect(accepted.fen).toBe("4k3/8/8/8/8/8/8/4K3 b - - 0 1");
    expect(serializeFEN(getSessionPosition(createGameSession(accepted.position)))).toBe(accepted.fen);
  });

  it("does not ask for confirmation until a draft passes validation", () => {
    const confirm = vi.fn(() => true);
    const invalidDraft = placeDraftPiece(createPositionDraft(sparsePosition()), square("e8"), null);
    expect(preparePositionSetup(invalidDraft, confirm).kind).toBe("invalid");
    expect(confirm).not.toHaveBeenCalled();
  });
});
