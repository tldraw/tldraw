---
title: Fan-out visualizer
component: ./FanOutVisualizerExample.tsx
priority: 99
keywords: [debug, performance, flush, effects, reactivity, fan-out, signals]
---

Watch which shapes each state change reaches, live or replayed in slow motion.

---

Every change to tldraw's state walks everything that depends on it, and each effect it reaches checks whether it needs to re-run. This example records those flushes and draws them over the board: shapes flash as changes reach them, a replay mode plays the recording back one flush at a time, and a heatmap shows where changes concentrate. Grey means an effect was reached and skipped, orange that it re-ran, and red that it re-rendered a component.
