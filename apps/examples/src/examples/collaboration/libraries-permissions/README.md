---
title: Library permissions
component: ./LibrariesPermissionsExample.tsx
priority: 22
keywords: [libraries, library, permissions, can, registerPermissionHandler, roles, readonly]
---

Decide what a user may do in the libraries panel with the editor's permission handlers.

---

The libraries UI asks `editor.can` before it offers a change, with the same keys a `LibrarySource` answers: `create-library-items`, `delete-library-items`, `update-libraries` and so on. Register a handler for a key with `editor.registerPermissionHandler` to refuse it. A change is offered only when both the handlers and the source allow it. Handlers only advise the UI, so the same rule also runs in `onBeforeCommit` through `getLibraryRejection`, which refuses the write itself.

Here libraries can't be deleted, and an item can be deleted only until it is named. Add a few shapes to a library and open an item's menu: "Delete" is there. Rename the item and it is gone.
