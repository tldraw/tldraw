---
title: Checkers
component: ./CheckersExample.tsx
priority: 10
keywords:
  [
    permissions,
    game,
    onBeforeCommit,
    registerPermissionHandler,
    TLPermissions,
    turn-based,
    ownership,
    multiplayer,
  ]
---

Two players move their own pieces on their own turn, and capture the other side's.

---

A port of the checkers game from the first permissions spike (#8181) onto the v1 API.

- On your turn, drag your own pieces, and double-click one to crown it. Out of turn, your pieces have no handles.
- On your turn, select one of the other side's pieces and press delete to capture it.
- Pieces don't rotate or change color. The diff check rejects both, and the rotate handle is hidden.
- "End turn" asks an app-level `end-turn` permission, added to `TLPermissions` with `declare module`.

The turn lives in the document record's meta. Ending a turn is a write to that record, so the room checks it like any other change.
