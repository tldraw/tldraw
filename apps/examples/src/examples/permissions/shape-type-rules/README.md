---
title: Shape type rules
component: ./ShapeTypeRulesExample.tsx
priority: 7
keywords: [permissions, onBeforeCommit, can, registerPermissionHandler, restrict, shape types]
---

Allow only some kinds of shapes, with one diff check and one permission handler.

---

Pick a rule in the top panel:

- **No new shapes**: every drawing tool is disabled, and paste does nothing.
- **Only rectangles and ellipses**: only the rectangle and ellipse tools stay enabled.
- **Only red rectangles and blue ellipses**: the rectangle tool is enabled only while the color is red, and the ellipse tool only while it is blue. Select a red rectangle and pick green in the style panel: the change is reverted, and a toast shows why.

`onBeforeCommit` protects the store. It runs on every operation, including a paste, a style change and a change from code, and rejects the whole operation if a shape breaks the rule. The `create-shapes` permission handler protects the UI: the toolbar asks it before it enables a tool. Both read the same rule, and the rule is an atom, so the toolbar changes as soon as you pick another rule.

This example has no server. With sync, give the same `onBeforeCommit` to your room, so that a modified client cannot get past it.
