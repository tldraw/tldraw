---
title: Tic-tac-toe
component: ./TicTacToeExample.tsx
priority: 9
keywords:
  [permissions, game, onBeforeCommit, registerPermissionHandler, isEnabled, turn-based, multiplayer]
---

Two players, one board: each player places only their own mark, on their own turn.

---

A port of the tic-tac-toe game from the first permissions spike (#8181) onto the v1 API.

- Player X places only X pieces, and player O only O pieces. The other player's tool is disabled.
- You can place a piece only on your turn, in a free cell, and not after the game ends.
- Placed pieces and the board can be selected, but they have no handles and delete is disabled.

The turn lives in the document record's meta, so the room's diff check can read it. Each cell has a fixed shape id, so the diff check can find the pieces with `before.get` and work out the winner. The server writes the board straight into the room's storage, which skips the diff check.
