---
title: Commands without the tldraw UI
component: ./CommandsExample.tsx
priority: 1.6
keywords:
  [commands, keyboard shortcuts, keybindings, custom ui, hideui, tldraweditor, plugins, undo, zoom]
---

Build your own toolbar on top of the editor's commands. Keyboard shortcuts keep working without the tldraw UI.

---

A command is something the user can do, such as `undo` or `zoom-in`, with no UI attached. Plugins contribute commands and their default keys. The keyboard shortcuts plugin runs a command when its keys are pressed, and your buttons run the same command by id. This example has no tldraw UI at all: try cmd+z, shift+1 or `n` on the canvas.
