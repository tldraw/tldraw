---
title: Library owners
component: ./LibrariesOwnersExample.tsx
priority: 14
keywords: [libraries, library, owners, teams, composite, permissions, read-only, shared]
---

Combine libraries from several owners, such as the board, the user and their teams.

---

`CompositeLibrarySource` puts several sources together, each under an owner with a name. The panel lists every owner's libraries together. "Create library" in the panel's menu asks which owner the new library is for, a library's menu can copy it to another owner, and "Add to library" in the context menu names each library's owner.

The Packs owner's source refuses every action through `can`, so its items can be placed but its libraries can't be renamed, deleted or added to.
