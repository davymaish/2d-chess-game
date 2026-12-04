# 2D Chess Game

A local-first chess game for two people sharing a device, with an optional random-move computer opponent. [Play in your browser](https://davymaish.github.io/2d-chess-game/).

## Run locally

Requires Git, Node.js 22 or newer, and pnpm 11.25.0.

```sh
npm install --global pnpm@11.25.0
git clone https://github.com/davymaish/2d-chess-game.git
cd 2d-chess-game
pnpm install
pnpm dev
```

Open the local URL printed in the terminal (usually `http://localhost:5173/`).

## Features

- **Chess rules:** legal move validation, castling, en passant, pawn promotion, check, checkmate, stalemate, and automatic draw recognition.
- **Play options:** local two-player games, an optional random-legal-move computer opponent, board flipping, and five optional clock controls: 1+0, 3+2, 5+0, 10+0, and 15+10.
- **Custom positions:** arrange a temporary starting position and load positions using FEN.
- **Move review:** standard algebraic move notation, read-only game replay, and legal-move hints for reviewed positions.
- **Position sharing:** create a link to the current board position; links do not include move history or clock state.
- **Completed games:** browser-local archive, replay, deletion, result summaries, and bookmarks for positions in archived games.
- **Backup and notation:** download and restore completed-game archive backups; export games as PGN and preview PGN files.
- **Input access:** mouse, touch, and keyboard controls.

## Data and availability

In-progress games, completed games, and bookmarks are stored in the current browser. They are not synced between browsers or devices. Archive backups can be downloaded to preserve completed games.

The computer opponent makes random legal moves; it is not a strong chess engine. Online multiplayer is not available.
