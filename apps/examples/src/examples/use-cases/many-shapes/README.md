---
title: Many shapes
component: ./ManyShapesExample.tsx
priority: 5
keywords: [performance, stress test, many shapes, LOD, level of detail, culling]
---

Populate the canvas with hundreds of shapes to see tldraw's performance optimizations in action.

---

This example creates a large number of shapes to demonstrate how tldraw handles dense canvases. Try zooming out to see level-of-detail transitions: sticky note shadows disappear, draw-style strokes simplify to solid paths, and pattern fills flatten to solid colors.

Use "Zoom to fit" in the zoom menu (bottom left) to see all shapes at once and observe how culling, debounced zoom, and LOD work together.

For a repeatable comparison, choose **Fill to 4,000** to add overlapping grids of shapes. Zoom in one step and choose **Run pan test**. Toggle **Native pan** and repeat on the same board. The test moves the camera out and back over 120 animation frames. The displayed rate measures animation callbacks, which your display refresh rate can limit.
