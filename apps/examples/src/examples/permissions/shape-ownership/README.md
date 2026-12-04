---
title: Shape ownership
component: ./ShapeOwnershipExample.tsx
priority: 2
keywords: [permissions, onBeforeCommit, sync, owner, meta, registerPermissionHandler, multiplayer]
---

Let each user change and delete only the shapes that they made.

---

Alice and Bob share one room. Draw a shape as Alice, then select it as Bob: it has no handles, a drag does nothing, and delete is disabled.

Then turn on "Turn off this client's checks" for Bob. This acts like a modified client: Bob's UI lets him move Alice's shape, and the edit goes to the room. The room rejects it, Bob's editor reverts it, and a toast shows the room's reason.

The same `onBeforeCommit` runs in the room and in each editor. The room's answer is the one that counts. The editor's copy rejects most changes before they leave the client, and the permission handlers tell the UI what the user can do.
