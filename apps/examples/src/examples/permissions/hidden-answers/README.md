---
title: Hidden answers
component: ./HiddenAnswersExample.tsx
priority: 12
keywords:
  [permissions, getShapeVisibility, isShapeHidden, classroom, teacher, student, reveal, sync]
---

Hide each student's work from the other students until the teacher reveals it.

---

The teacher asks a question: x + 1 = 2. Each person works in their own frame. Sam, Ana and Leo see the question and their own work, but not each other's work or the teacher's answer. The teacher sees everything.

Click "Reveal answers" as the teacher. Now everyone sees every answer and the work behind it. Click "Hide answers" to hide them again.

`getShapeVisibility` hides the shapes, and `editor.isShapeHidden` counts the hidden shapes for each student's hint. The reveal is a flag in the document's `meta`, so it syncs to every editor. A student cannot change the flag or another person's shapes, or draw outside their own frame, because `onBeforeCommit` rejects the change in the room and in each editor.

Hidden shapes still reach every client: this hides them in the UI, not from someone who reads the store. For a real test, keep the answers off the client until the reveal.
