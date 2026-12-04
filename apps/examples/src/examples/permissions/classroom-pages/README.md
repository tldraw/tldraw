---
title: Classroom pages
component: ./ClassroomPagesExample.tsx
priority: 4
keywords: [permissions, pages, classroom, teacher, student, onBeforeCommit, sync]
---

Give each student a page of their own, and keep the other pages read-only for them.

---

The teacher can change every page. Sam, a student, can draw only on "Sam's page". Sam can open the worksheet and Ana's page, but the drawing tools are disabled there, and Sam cannot add, rename or delete pages.

One `onBeforeCommit` runs in the room and in each editor. It finds the page of each changed shape through its parents, so a shape inside a frame counts too. A student cannot move a shape from their page to another page, because the check looks at the shape before and after the change.
