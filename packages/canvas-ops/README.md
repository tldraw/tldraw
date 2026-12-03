# @tldraw/canvas-ops

The ops an agent edits a tldraw.com board with (the MCP server's `apply_ops`), applied with the
Editor API. It depends only on `tldraw` and `zod`, so any editor can apply a batch: the user's open
tab today, or a headless editor on a server.

It exports the ops, their schema and `createCanvasOpsReceiver`, and what callers share without zod
(`src/protocol.ts`): the `apply_ops` request, the batch key's `document.meta` entry, and the op
schema as JSON schema. `@tldraw/dotcom-shared` re-exports those. The package has no side effects, so
the sync worker, which bundles dotcom-shared, leaves zod and the ops out.
