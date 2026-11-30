---
title: Permissions on the client only
component: ./PermissionsClientOnlyExample.tsx
priority: 20
keywords: [permissions, permissions, onBeforeCommit, owner, read only]
---

Let each user change only the shapes they created, with `onBeforeCommit` and permission handlers on the client.

---

`onBeforeCommit` runs on every operation. It rejects an operation that changes or deletes a shape that another user owns, and the editor reverts the whole operation and emits `'rejected'`.

The permission handlers tell the UI what the user can do before they try. Select a shape that another user owns: the default UI shows no handles, disables the style panel and the delete action, and does not start a drag. The default UI passes the shapes it acts on to `editor.can('edit-shapes', { shapes })`, so each shape gets its own answer, and the eraser skips shapes that another user owns.

The two editors sync through a room in the browser that does no checks. Without checks on the server, nothing stops a user who changes the code in their browser. Run the same `onBeforeCommit` in your room to enforce it.
