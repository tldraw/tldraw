---
title: Live role switching
component: ./LiveRoleSwitchingExample.tsx
priority: 2
keywords: [permissions, roles, viewer, commenter, editor, sync, custom message, comments]
---

Change a user's role while they are on the board, and watch their UI change.

---

The teacher sets the student's role in the header: viewer, commenter or editor. The room keeps the role table and sends each change to the student's editor as a custom message.

- **Viewer**: the drawing tools, the comment tool and the edit actions are disabled.
- **Commenter**: only the comment tool is enabled. The student can add, reply to and react to comments.
- **Editor**: everything is enabled.

Make the student an editor and start to draw. Then make them a viewer. The tools are disabled at once. A change that was on its way to the room when the role changed is rejected, and the student's editor reverts it.
