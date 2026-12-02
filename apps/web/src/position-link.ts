export const POSITION_LINK_PREFIX = "#position=";
export const MAX_POSITION_LINK_HASH_LENGTH = 512;
// Keep in sync with the character limit enforced by chess-core's parseFEN.
const MAX_FEN_LENGTH = 128;

export type PositionLinkReadResult =
  | { readonly kind: "none" }
  | { readonly kind: "fen"; readonly fen: string }
  | { readonly kind: "unsupported"; readonly message: string }
  | { readonly kind: "invalid"; readonly message: string };

export function createPositionLink(baseUrl: string, fen: string): string | null {
  try {
    const url = new URL(baseUrl);
    url.hash = `position=${encodeURIComponent(fen)}`;
    if (url.hash.length > MAX_POSITION_LINK_HASH_LENGTH) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function readPositionLink(hash: string): PositionLinkReadResult {
  if (!hash) return { kind: "none" };
  if (hash.length > MAX_POSITION_LINK_HASH_LENGTH) {
    return { kind: "invalid", message: "This position link is too long and was not loaded." };
  }
  if (!hash.startsWith(POSITION_LINK_PREFIX)) {
    return { kind: "unsupported", message: "This link does not contain a supported chess position." };
  }

  let fen: string;
  try {
    fen = decodeURIComponent(hash.slice(POSITION_LINK_PREFIX.length));
  } catch {
    return { kind: "invalid", message: "The position link contains invalid URL encoding." };
  }
  if (!fen || fen.length > MAX_FEN_LENGTH) {
    return { kind: "invalid", message: "The position link has an empty or oversized FEN payload." };
  }
  return { kind: "fen", fen };
}
