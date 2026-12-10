---
title: Fill and outline colors
component: ./FillAndOutlineColorsExample.tsx
priority: 3.6
keywords: [fill, outline, stroke, font, color input, hex, style panel, styleprop, display values]
---

Give geo shapes separate fill, outline, and font colors.

---

Built-in geo shapes draw their outline and fill with one theme color. This example adds three styles to the geo shape, `fillColor`, `outlineColor`, and `fontColor`, that each hold a hex color. `GeoShapeUtil.configure` draws the shape with them through `getCustomDisplayValues`.

When you style geo shapes, the style panel replaces the theme color swatches with a native color input for each one. Picking a fill color gives unfilled shapes a solid fill.

Other shapes keep the theme color swatches, and so does a selection that mixes them with geo shapes. Picking a swatch there clears the custom colors on the geo shapes, and they follow the theme again. Theme colors adapt to dark mode, but custom hex colors don't.

To set a custom stroke width as well, see the [geo stroke width example](https://tldraw.dev/examples/geo-stroke-width). To add custom styles to your own shapes, see the [custom shape with custom styles example](https://tldraw.dev/examples/shape-with-custom-styles).
