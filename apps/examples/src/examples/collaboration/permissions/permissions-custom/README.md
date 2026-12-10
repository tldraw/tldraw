---
title: Custom permissions
component: ./PermissionsCustomExample.tsx
priority: 3
keywords: [permissions, can, registerPermissionHandler, custom, declare module, approve]
---

Add your own permission and ask it from your own UI.

---

The built-in permissions cover what the default UI does with shapes and pages. To gate an action of your own, declare a permission and the data it carries in `TLPermissions` with `declare module '@tldraw/tlschema'`. Then register a handler for it and ask `editor.can()` from your UI, the same as for a built-in permission.

This example adds an `approve-shapes` permission. Only a reviewer can approve shapes, and approved shapes turn green. An `update-shapes` and a `delete-shapes` handler then stop writers from changing approved shapes. Draw something as a writer, switch to reviewer and approve it, then switch back.

Handlers are advisory: they change what the UI offers, and do not stop a write. In a multiplayer app, also enforce the same rule on the server.
