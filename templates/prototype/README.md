# tldraw prototype

A prototyping canvas built on the [tldraw SDK](https://tldraw.dev). Screens are real React components running live on the canvas, so designers and product teams review the actual product, comment on it, and let an agent pick up the comments.

- **Live screens.** Each screen shape runs a route of this app in an iframe, at desktop, tablet or mobile size. Double-click a screen (or press Interact) to use it; press Esc to go back to the canvas.
- **Library.** The left panel lists every screen in `src/screens/registry.ts`. Click one to place it, or drag it onto the canvas.
- **Inspector and layers.** The right panel shows the selected screen's device, source file and actions, and a layer list for the page.
- **Comments.** Pin comments on screens with the comment tool. Open the sidebar with the Comments button.
- **Agent loop.** In development, open comment threads are written to `.design/comments.json`, and an agent can resolve them over HTTP.
- **Save to repo.** In development, Save to repo writes the board to `boards/main.tldr`. Commit it to publish the board. A fresh checkout loads it.
- **Freeze.** Freezing a screen replaces the live app with a static card, so comments sit on a fixed state while the code changes underneath.

## Run it

```bash
pnpm install
pnpm dev
```

## Add a screen

1. Create a component in `src/screens/`, for example `src/screens/checkout.tsx`, with a default export.
2. Add an entry to `SCREENS` in `src/screens/registry.ts` with its `id`, `name`, `group`, `device` and `source` path.

Screens read their data from `src/screens/mock-data.ts`. Keep them off live backends: replace the fixtures with an anonymised snapshot of production data, refreshed on a schedule, and every screen stays realistic.

Each screen is served at `/screen.html?id=<id>`, so you can also open it on its own.

## The agent loop

While `pnpm dev` runs, the canvas pushes its open threads to the dev server, which writes them to `.design/comments.json`:

```json
{
	"threads": [
		{
			"threadId": "comment_thread:…",
			"page": "Page 1",
			"screenId": "dashboard",
			"source": "src/screens/dashboard.tsx",
			"comments": [{ "author": "dana", "text": "Make the chart taller", "at": "…" }]
		}
	]
}
```

An agent reads the file (or `GET /__design/comments`), changes the screen's source, and resolves the thread with a note:

```bash
curl -X POST "http://localhost:5173/__design/comments/<threadId>/resolve" \
  -H 'Content-Type: application/json' \
  -d '{"note": "Chart height is now 320px."}'
```

Within two seconds the canvas posts the note as a reply from the agent and resolves the thread. Vite hot-reloads the screen, so the change is already visible.

## Serving screens from another origin

Set `VITE_SCREEN_ORIGIN` to serve screens from a different origin from the canvas, for example a deployed preview of your app:

```bash
VITE_SCREEN_ORIGIN=https://preview.example.com pnpm dev
```

The origin must serve `/screen.html?id=<id>`. When it is a different site from the canvas, Chromium runs the screens in their own process, which keeps the canvas responsive with many screens open.

## Performance

A screen's iframe mounts the first time it scrolls into view and then stays mounted, hidden while off screen, so the running app keeps its state. Below 20% zoom, screens show a placeholder. At most 30 screens keep an iframe; past that, the least recently viewed ones unmount.

## Not included

- **Sign-in and identity.** `src/people.ts` is a stand-in user directory. Replace it with your identity provider.
- **Notifications.** Mentions and replies don't notify anyone. Hook `onPostComment` in `src/people.ts` to send them to Slack or email.
- **Multiplayer.** The board is stored in the browser and in `boards/main.tldr`. For real-time collaboration, see [tldraw sync](https://tldraw.dev/docs/sync).
- **Screenshots.** Freeze shows a static card, not an image of the screen. To capture real screenshots, render each `/screen.html?id=<id>` in a headless browser such as Playwright and place the image on the canvas.
