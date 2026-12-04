---
title: Placement rules
component: ./PlacementRulesExample.tsx
priority: 8
keywords: [permissions, onBeforeCommit, frames, placement, move]
---

Rules about where shapes go and how they move, with one diff check.

---

This example has two rules:

- **New shapes go inside frames.** Draw a frame anywhere, and draw other shapes inside a frame. Draw or paste a shape on the empty canvas, and the editor reverts it. After that, you can move a shape anywhere.
- **Rectangles and ellipses do not move together.** Select the rectangle and the ellipse and drag them. The editor reverts the move. You can still move each one alone.

Each rejection shows its reason as a toast. These rules depend on where the user drops a shape, which the UI does not know before the user acts, so there are no permission handlers here. The diff check alone protects the store.

This example has no server. With sync, give the same `onBeforeCommit` to your room.
