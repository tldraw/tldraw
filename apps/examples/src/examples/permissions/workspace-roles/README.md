---
title: Workspace roles and share links
component: ./WorkspaceRolesExample.tsx
priority: 1
keywords: [permissions, onBeforeCommit, sync, roles, owner, member, guest, share link, invite]
---

Give owners, members and guests different rights, and let the owner change what a share link gives.

---

Olivia owns the workspace, Max is a member, and the third column is a guest who opened a share link.

- The owner can change shapes and pages.
- A member can change shapes, but not pages: the page menu cannot add, rename or delete pages.
- A guest gets what the link gives. With "View" the guest sees no drawing tools. With "Edit" the guest has the same rights as a member.

Change the link in Olivia's column. The guest's UI changes at once, with no reconnect. Turn the link off, and the room closes the guest's session. The guest's client does not reconnect, and "Open the link again" is turned away until the link is on again.

One table says which permissions each role has. The diff check and the permission handlers both read it, so the UI and the store always agree.
