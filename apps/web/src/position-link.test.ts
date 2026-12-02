import { describe, expect, it, vi } from "vitest";
import { FEN_REPLACEMENT_CONFIRMATION, prepareFenImport } from "./fen-import.js";
import { createPositionLink, MAX_POSITION_LINK_HASH_LENGTH, readPositionLink } from "./position-link.js";

const playableFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

describe("shareable position links", () => {
  it("round-trips a FEN in the URL fragment without changing the path or query", () => {
    const url = createPositionLink("https://chess.example/play?theme=dark#old", playableFen);
    expect(url).not.toBeNull();
    const parsedUrl = new URL(url!);
    expect(parsedUrl.pathname).toBe("/play");
    expect(parsedUrl.search).toBe("?theme=dark");
    expect(readPositionLink(parsedUrl.hash)).toEqual({ kind: "fen", fen: playableFen });
  });

  it("rejects unsupported, malformed, and oversized fragments before applying a FEN", () => {
    expect(readPositionLink("")).toEqual({ kind: "none" });
    expect(readPositionLink("#other=position").kind).toBe("unsupported");
    expect(readPositionLink("#position=%E0%A4%A").kind).toBe("invalid");
    expect(readPositionLink(`#position=${"x".repeat(MAX_POSITION_LINK_HASH_LENGTH)}`).kind).toBe("invalid");
    expect(readPositionLink(`#position=${"x".repeat(129)}`).kind).toBe("invalid");
    expect(createPositionLink("not a URL", playableFen)).toBeNull();
  });

  it("routes decoded content through FEN validation and leaves replacement canceled", () => {
    const invalidLink = readPositionLink("#position=not%20a%20FEN");
    expect(invalidLink.kind).toBe("fen");
    if (invalidLink.kind !== "fen") return;
    const confirm = vi.fn(() => true);
    expect(prepareFenImport(invalidLink.fen, true, confirm).kind).toBe("invalid");
    expect(confirm).not.toHaveBeenCalled();

    const validLink = readPositionLink(`#position=${encodeURIComponent(playableFen)}`);
    expect(validLink.kind).toBe("fen");
    if (validLink.kind !== "fen") return;
    const rejectReplacement = vi.fn(() => false);
    expect(prepareFenImport(validLink.fen, true, rejectReplacement)).toEqual({ kind: "cancelled" });
    expect(rejectReplacement).toHaveBeenCalledOnce();
    expect(FEN_REPLACEMENT_CONFIRMATION).toMatch(/replace the current position, move history, and clock state/i);
  });
});
