---
title: Toggling shape creation
component: ./TogglingShapeCreationExample.tsx
priority: 9
keywords: [permissions, create-shapes, registerPermissionHandler, useEffect, timer]
---

Turn shape creation on and off every five seconds by adding and removing a permission handler.

---

Draw a rectangle while shape creation is on. When it turns off, the drawing tools become disabled. You can still select, move, resize, and delete the rectangle. After five seconds the drawing tools become available again.

The handler controls the default UI. To reject changes made directly through the editor API, use `onBeforeCommit`.
