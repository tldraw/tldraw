---
title: Scan to shapes
component: ./ScanToShapesExample.tsx
priority: 11
keywords:
  [scan, whiteboard, photo, camera, import, handwriting, ocr, vision, image, external content]
---

Photograph a whiteboard or a sheet of paper and rebuild it as native tldraw shapes.

---

Scan with the camera, upload a photo, drop one onto the canvas, or select an image that is already there and choose "Convert to shapes". Boxes become geo shapes, arrows become arrows bound to the shapes they join, handwriting becomes text, and sticky notes become notes. Anything that is not recognized is kept as freehand draw shapes, so nothing in the photo is lost. The result is placed beside the photo as a single undoable step.

The import works in two halves. In the browser, the photo is separated into ink and surface, which is what finds exact positions. A recognizer then says what the ink means: it is a function that takes the photo and returns a list of elements, and it only has to be roughly right about where things are, because each element is snapped onto the ink it describes.

The recognizer in this example posts the photo to `/api/scan/recognize`, which the examples dev server provides when it has a model key. To turn it on locally, add a key to `apps/examples/.env.local`:

```
OPENROUTER_API_KEY=...
```

An `ANTHROPIC_API_KEY` works too, and `SCAN_RECOGNIZER_MODEL` picks a different model.

Without a key, or on the deployed examples site, there is no recognizer and photos are imported as freehand strokes only. In your own app, pass `createEndpointRecognizer` the URL of an endpoint on your backend, or write a recognizer of your own.
