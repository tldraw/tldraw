---
title: Pictionary
component: ./PictionaryExample.tsx
priority: 11
keywords:
  [
    permissions,
    game,
    onBeforeCommit,
    registerPermissionHandler,
    custom message,
    role-based,
    multiplayer,
  ]
---

The drawer draws, the guesser watches, and only the drawer sees the word.

---

A port of the Pictionary game from the first permissions spike (#8181) onto the v1 API.

- Only the drawer can draw. For the guesser, the default toolbar disables the drawing tools by itself.
- "Next round" is a server action: it clears the board, passes the pen, and sends the new drawer the word.
- The word is not in the document. v1 has no read checks, so every client gets every record. The drawer gets the word from the server instead.
