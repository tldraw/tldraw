---
title: Hide or disable denied tools
component: ./HideOrDisableToolsExample.tsx
priority: 0
keywords:
  [permissions, toolbar, overrides, tools, actions, isAvailable, isEnabled, read-only, roles]
---

Start from the default UI, where a denied tool is disabled. Then override the defaults to hide the tools that a role can never use.

---

Two limits apply to the user:

- **The role**: an editor can add any shape, a diagrammer can add only geo shapes, arrows and text, and a viewer is read-only.
- **The shape limit**: a page holds at most 8 shapes. Delete a shape to add another one.

With "Disable (default)", the toolbar shows every tool and disables each one that a permission rejects. This is the SDK default, because a permission handler does not say whether its rejection is permanent.

With "Hide (app override)", the app removes the tools that the role can never use, and hides the insert media and insert embed actions in the menus. The shape limit still disables the other tools, because the user can change it. Make the user a viewer to see read-only mode, which removes the editing tools in both cases.
