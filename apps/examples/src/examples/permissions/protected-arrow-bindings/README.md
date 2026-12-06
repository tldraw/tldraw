---
title: Protected arrow bindings
component: ./ProtectedArrowBindingsExample.tsx
priority: 5
keywords: [permissions, onBeforeCommit, sync, bindings, arrows, canBind, protected]
---

Let users draw arrows, but not connect them to protected shapes.

---

The teacher's worksheet has two protected boxes. The student can draw arrows anywhere, but an arrow does not snap to a protected box, and the student cannot move or delete the boxes. When the teacher moves a box, arrows that the teacher connected to it move too.

Turn on "Turn off this client's checks" for the student. The arrow then snaps to a protected box. The room rejects the change that connects it, the student's editor reverts that change, and a toast shows the room's reason. The arrow stays where it was before it reached the box.

`onBeforeCommit` checks each new or changed binding. The UI check is `canBind` on the arrow shape util, which the arrow tool asks before it snaps to a shape.
