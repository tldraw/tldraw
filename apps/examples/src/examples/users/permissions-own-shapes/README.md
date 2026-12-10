---
title: Permissions for own shapes
component: ./PermissionsOwnShapesExample.tsx
priority: 10
keywords: [permissions, can, registerPermissionHandler, owner, access, authorization]
---

Let users change and delete only the shapes that they created.

---

`editor.registerPermissionHandler(permission, handler)` tells the default UI what the current user can do. Before the UI offers an action, it calls `editor.can(permission, data)`, which asks each handler registered for that permission. A handler returns `false` to reject.

This example stamps the creator's id on `meta.owner` when a shape is created. Handlers for `update-shapes` and `delete-shapes` reject shapes that have a different owner. Switch between Alice and Bob with the buttons at the top. You cannot move, resize, edit or delete the other user's shapes, and the menus do not offer those actions.

Handlers are advisory: they change what the UI offers, and do not stop a write. In a multiplayer app, also enforce the same rule on the server.
