---
title: Library permissions
component: ./LibrariesPermissionsExample.tsx
priority: 22
keywords: [libraries, library, permissions, can, registerPermissionHandler, roles, readonly]
---

Decide what a user may do in the libraries panel with the editor's permission handlers.

---

The libraries UI asks `editor.can` before it offers a change, with keys such as `create-library-items`, `delete-library-items` and `update-libraries`. It registers the library source as a handler for them, and you can register your own with `editor.registerPermissionHandler`. A change is offered only when every handler allows it.

Here libraries can't be deleted, and an item can be deleted only until it is named. Add a few shapes to a library and open an item's menu: "Delete" is there. Rename the item and it is gone.
