---
title: Geo stroke width
component: ./GeoStrokeWidthExample.tsx
priority: 3.55
keywords: [stroke width, line width, thickness, number input, style panel, styleprop]
---

Set a geo shape's stroke width with a number input.

---

Built-in geo shapes offer four stroke sizes. This example adds a numeric `strokeWidth` style to the geo shape, and `GeoShapeUtil.configure` draws the stroke with it through `getCustomDisplayValues`.

The style panel gets a number input that accepts widths from 0.5 to 40. The width is in page units: at 100% zoom and the shape's base scale, one unit is one pixel.

The size style still sets the label's font size. When the selected shapes have different widths, the input shows a dash, and typing a value sets it on all of them.

For custom outline and fill colors, see the [fill and outline colors example](https://tldraw.dev/examples/fill-and-outline-colors). For a preset picker on draw shapes, see the [stroke size picker example](https://tldraw.dev/examples/stroke-size-picker).
