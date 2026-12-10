---
title: Library permissions
component: ./LibrariesPermissionsExample.tsx
priority: 22
keywords: [libraries, library, permissions, can, registerPermissionHandler, roles, readonly]
---

Decide what a user may do in the libraries panel with the editor's permission handlers.

---

The libraries UI asks `editor.can` before it offers a change, with keys such as `create-library-items`, `delete-library-items` and `update-libraries`. Register a handler for a key with `editor.registerPermissionHandler` to decide who may make it. A library source doesn't answer for permissions: it only says what its own state rules out, such as a read-only pack.

Here libraries can't be deleted, and an item can be deleted only until it is named. Add a few shapes to a library and open an item's menu: "Delete" is there. Rename the item and it is gone.
