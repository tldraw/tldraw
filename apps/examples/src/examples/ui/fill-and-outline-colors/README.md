---
title: Fill and outline colors
component: ./FillAndOutlineColorsExample.tsx
priority: 3.6
keywords: [fill, outline, stroke, color input, hex, style panel, styleprop, display values]
---

Give geo shapes a custom outline color and a custom fill color.

---

Built-in geo shapes draw their outline and fill with one theme color. This example adds two styles to the geo shape, `outlineColor` and `fillColor`, that each hold a hex color. `GeoShapeUtil.configure` draws the shape with them through `getCustomDisplayValues`.

The style panel gets a native color input for each one. Picking a fill color gives unfilled shapes a solid fill.

The theme color swatches still work. Picking one clears the custom colors, and the shape follows the theme again. Theme colors adapt to dark mode, but custom hex colors don't.

To set a custom stroke width as well, see the [geo stroke width example](https://tldraw.dev/examples/geo-stroke-width). To add custom styles to your own shapes, see the [custom shape with custom styles example](https://tldraw.dev/examples/shape-with-custom-styles).
