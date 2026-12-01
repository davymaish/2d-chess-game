# 2D Chess Game

Play a local two-player game of chess in your browser. Both players use the same device; your in-progress game is saved in this browser.

## Play a game

1. Select a piece belonging to the side to move. Its legal destinations are highlighted.
2. Select a highlighted square to make the move. If a pawn reaches the far rank, choose its promotion piece.
3. Use **New game** to start over, or **Flip board** to change which side is at the bottom.

The rules include castling, en passant, promotion, check, checkmate, and stalemate. Draws are recognized for insufficient material, the fifty-move rule, and threefold repetition.

### Keyboard and touch

You can tap squares on a touch screen. With a keyboard, focus a board square, use the arrow keys to move focus, and press Enter or Space to select a piece or destination. Press Escape to clear the current selection. Board controls and move-review controls are keyboard accessible.

## Chess clock

The clock is optional. Choose a time control before the first move, then select **Start clock** when you are ready. The clock runs only after it has been started; use **Pause clock** and **Resume clock** to control it.

Available time controls are Bullet 1+0, Blitz 3+2, Blitz 5+0, Rapid 10+0, and Rapid 15+10. Once the clock has been started, its increment is added after each move.

## Review moves

After at least one move, select **Review moves** to browse the game. Use the replay buttons or select a move in the history to jump through the game. The board is read-only during review. Select a piece to see legal-move hints for the position being reviewed; selecting a hinted square will not make a move.

Select **Exit review** to return to the current game.

## FEN and PGN

### FEN positions

FEN describes a chess position in six fields. Select **Show current FEN** to place the current position in the text box. Paste a valid FEN into the box and select **Load position** to start from that position. If the current game has progressed, the app asks before replacing it.

### PGN games

Select **Export PGN** to put the current game's moves and result in the PGN text box. To inspect a PGN, paste it into the box and select **Preview import**. The preview shows the parsed game without changing the board; it does not load the imported game into play.

## Saving and privacy

The app automatically saves the in-progress game in this browser and restores it when you return. A saved clock is restored paused, and time spent with the app closed is not deducted. Completed games are not retained as an archive.

Saved data stays in this browser and is not synced to an account or another device. Clearing this site's browser data may remove the saved game.

## What is available

This is a local two-player game for people sharing one device. It does not include online multiplayer or a computer opponent.
