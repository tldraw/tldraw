---
title: Commenting
component: ./CommentingExample.tsx
priority: 1
keywords:
  [
    comments,
    commenting,
    plugins,
    comment thread,
    annotations,
    feedback,
    review,
    collaboration,
    pins,
  ]
---

Add comment threads to the canvas with the commenting toolkit.

---

Comment threads are records in the editor's store, so they persist and sync exactly like shapes. Add the commenting plugins and one plugin of your own that says who the user is. That is the whole integration: the plugins add the record types to the store, the tool, the `c` key, and the comments layer.

Press `c` or pick the comment tool, then click anywhere to start a thread, click a shape to attach one to it, or drag to comment on a region (turned on here with `createCommentingPlugins({ enableRegions: true })`). Type `@` in a composer to mention someone; the suggestions come from `getMentionSuggestions`.

Commenting is a licensed feature. Everything works in local development, but a deployed app needs a license key that includes commenting.
