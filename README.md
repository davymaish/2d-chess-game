# 2D Chess Game

Play chess locally in your browser. Two people can share the device, or one person can play White against the optional local computer. Your in-progress game is saved in this browser.

## Get the game running on your computer

You can play from the [GitHub Pages site](https://davymaish.github.io/2d-chess-game/) without installing anything. To run a copy from GitHub on your computer, install Git, Node.js 22 or newer, and pnpm 11.25.0. Then open a terminal and run:

```sh
npm install --global pnpm@11.25.0
git clone https://github.com/davymaish/2d-chess-game.git
cd 2d-chess-game
pnpm install
pnpm dev
```

The terminal prints a local address, usually `http://localhost:5173/`. Open that address in your browser to play. Leave the terminal open while playing; press **Ctrl+C** there to stop the local app.

## Play a game

1. Select a piece belonging to the side to move. Its legal destinations are highlighted.
2. Select a highlighted square to make the move. If a pawn reaches the far rank, choose its promotion piece.
3. Use **New game** to start over, or **Flip board** to change which side is at the bottom.

To play against the computer, enable **Play against the random-move computer as White**. The computer controls Black and chooses a random legal move after a short delay. It is intentionally simple and is not a strength-calibrated chess engine. Computer-opponent mode is local to the current page and is not saved as a player setting.

The rules include castling, en passant, promotion, check, checkmate, and stalemate. Draws are recognized for insufficient material, the fifty-move rule, and threefold repetition.

### Keyboard and touch

You can tap squares on a touch screen. With a keyboard, focus a board square, use the arrow keys to move focus, and press Enter or Space to select a piece or destination. Press Escape to clear the current selection. Board controls and move-review controls are keyboard accessible.

## Chess clock

The clock is optional. Choose a time control before the first move, then select **Start clock** when you are ready. The clock runs only after it has been started; use **Pause clock** and **Resume clock** to control it.

Available time controls are Bullet 1+0, Blitz 3+2, Blitz 5+0, Rapid 10+0, and Rapid 15+10. Once the clock has been started, its increment is added after each move.

## Review moves

After at least one move, select **Review moves** to browse the game. The move history uses standard algebraic notation (SAN), including captures, castling, promotions, check, and checkmate. Use the replay buttons or select a move in the history to jump through the game. The board is read-only during review. Select a piece to see legal-move hints for the position being reviewed; selecting a hinted square will not make a move.

Select **Exit review** to return to the current game.

## FEN and PGN

### FEN positions

FEN describes a chess position in six fields. Select **Show current FEN** to place the current position in the text box. Paste a valid FEN into the box and select **Load position** to start from that position. If the current game has progressed, the app asks before replacing it.

Select **Copy position link** to share the current board position in a URL fragment limited to 512 characters. The link contains only the position, not the move history or clock. Opening a valid link starts from that position; if the current game has progressed, the app asks before replacing it. Invalid or oversized link data leaves the current game unchanged. If clipboard access is unavailable, select and copy the link shown below the buttons.

### PGN games

Select **Export PGN** to put the current game's moves and result in the PGN text box. To inspect a PGN, paste it into the box and select **Preview import**. The preview shows the parsed game without changing the board; it does not load the imported game into play.

## Saving, completed games, and privacy

The app automatically saves the in-progress game in this browser and restores it when you return. A saved clock is restored paused, and time spent with the app closed is not deducted. Completed games appear in the **Completed games** panel, where you can open read-only replays or delete individual games. The panel also derives win, draw, and loss totals for each side from the archived results.

While replaying an archived game, select **Bookmark current position** to save a reference to that game's current replay position. Reopen a saved position from **Position bookmarks** in the Completed games panel. Bookmarks are stored only in this browser and refer to the archived game rather than copying its board data; they are not included in archive backups. If you delete a game, its bookmark is shown as unavailable and can be removed from the list.

### Archive backups

Select **Download backup** in the Completed games panel to save a JSON copy of the completed-game archive. The current format is `2d-chess-completed-games`, version 1, with a maximum file size of 2 MiB; it contains archived games, not the in-progress game or clock. The archive is bounded to 100 games and each game's validated move timeline is included.

To restore, choose a backup with **Restore backup**. The file is validated before changes are offered. After confirmation, new game IDs are added to the current archive and IDs already present are skipped; restore does not replace the archive. Only the current documented format and version are supported.

Saved data stays in this browser and is not synced to an account or another device. Clearing this site's browser data may remove the in-progress save and completed-game archive, so keep a downloaded backup separately if you want to preserve completed games.

## What is available

The app works locally in this browser. It does not include online multiplayer or a strong computer opponent.
