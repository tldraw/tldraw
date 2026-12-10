---
title: Permissions by role
component: ./PermissionsRolesExample.tsx
priority: 11
keywords: [permissions, can, registerPermissionHandler, roles, readonly, access, authorization]
---

Change what the UI offers with the current user's role.

---

This example has four roles:

- **Viewer**: the editor is read-only, so no handler is necessary.
- **Contributor**: can add, change and delete sticky notes only. The toolbar disables every other shape tool.
- **Editor**: can change all shapes, but not pages.
- **Admin**: can do everything.

The handlers read the role from an atom. `editor.can()` is reactive, so the toolbar, menus and page menu update immediately when you select a different role. Each permission gets its own handler, and the `shapes` data tells the `create-shapes` handler which shape types the UI is about to create.

Handlers are advisory: they change what the UI offers, and do not stop a write. In a multiplayer app, also enforce the same rule on the server.
