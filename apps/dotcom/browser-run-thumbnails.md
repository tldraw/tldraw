# Browser Run thumbnails and MCP screenshots

Issues:

- <https://github.com/tldraw/tldraw/issues/9502>
- <https://github.com/tldraw/tldraw/issues/9497>

tldraw.com can capture PNG thumbnails of public boards by taking a Cloudflare Browser Rendering `/screenshot` of a tldraw-owned render page, called straight through the `BROWSER` binding's `quickAction` Quick Actions method — no `@cloudflare/puppeteer` and no API token (requires `compatibility_date >= 2026-03-24`). There are two consumers, both served by the sync worker:

- an MCP server at `POST /api/app/mcp` exposing `search_boards`, which finds a caller's boards by name, and a drill-down over four more: `get_board_info` lists a board's pages (id, name, 0-based index, and whether each has content), `get_page_info` lists one page's clusters of shapes, `get_cluster_info` describes the shapes inside one or more clusters, and `get_cluster_screenshot` returns a PNG of one or more clusters, drawn edge to edge at their exact aspect ratio. **It requires authentication** — see "Authentication on the MCP server"; and
- a board OG image endpoint, `GET /api/app/social-preview/:prefix/:slug/image`, built for high-traffic paths (link unfurls, crawlers): it serves only from the R2 cache and delegates rendering to a queue consumer, so a request never waits on Browser Run. It lives under the `social-preview` route family alongside the crawler HTML that references it.

**The MCP tools don't use Browser Run for now.** They work only through the caller's open tab: see "Working in an open tab". The numbered steps under "Architecture" are how they used to reach a render, and thumbnails and OG images still render that way.

Rendering runs through the Browser Rendering `/screenshot` Quick Action, invoked from the worker via the `BROWSER` binding's `quickAction` method (`env.BROWSER.quickAction('screenshot', …)`). Chrome runs in Cloudflare's Browser Rendering fleet, not in the worker isolate. The pipeline never hands the browser a user-provided URL: the worker resolves the board, mints a short-lived signed render job, and the screenshot only ever targets the internal render page with that token. **Rendering is not gated on public viewability — serving is.** A thumbnail is generated for every board, private ones included, so that an owner-facing surface has one to show; the OG image route re-applies the public gate on every request. See "Rendering every board" below for what that means for the render token. The MCP surface exposes page metadata, shape clusters — including their shape records, with rich text flattened to a plain string — and cluster screenshots: no arbitrary selectors or arbitrary URLs, and no board the authenticated caller could not already open in a browser.

## Architecture

0. The request carries an OAuth bearer token, which the worker verifies before it reads the JSON-RPC body at all. Every call needs one; there is no anonymous tier. See "Authentication on the MCP server".
1. A client calls `get_cluster_screenshot` with a board id — the `:slug` of a file (`https://www.tldraw.com/f/:slug`) or of a published board (`https://www.tldraw.com/p/:slug`) — a page (0-based ordinal or stable page id, default the first page), one or more cluster ids, an optional theme (default light), and an optional `size` for the image's longer side (64 to 2560px, default 2560). It typically calls `get_board_info` and `get_page_info` first to discover pages and clusters; those, and `get_cluster_info`, resolve the board the same way.
2. The sync worker resolves the id **against the authenticated caller**, as a file first and as a published-board slug second, so callers never need to know which kind of board they hold. Files resolve the id directly as the `file.id` and are admitted when `hasReadAccessToFile` says so: the caller owns the file, reaches it through the group that owns it, or the file is shared via link. `sharedLinkType` (`view` vs `edit`) is irrelevant to viewing; deleted files are refused, and test-slug files are refused downstream because they require admin auth. Published boards resolve through the `file` row (`getPublishedFileInfo`) and must be published — the published slug is the whole capability there, so no user check narrows or widens it. Boards the caller cannot see fail without spending any Browser Rendering capacity, and **fail identically to boards that do not exist**, so the fallback is not an existence oracle for file ids. A file admitted this way resolves under `access: 'render'`, which is what lets the tools reach an unshared board; published boards stay `access: 'public'`. See "Rendering every board".
3. The worker resolves the requested page from the board snapshot and clusters its shapes. Clustering needs real geometry and text, which only an editor can produce, so the first call for a given page and content version measures it through a render (`measurePageShapes`) and stores the result as a **cluster index** on the file's durable object; every later call for the same content reads that instead of rendering. See "The cluster index" below. It then resolves the cluster ids against those clusters, and builds an R2 cache key from board identity, a content version, the fixed 1200x630 output size, theme, and a digest of the sorted shape ids (`mcp/{kind}/{slug}/{version}/1200x630/{theme}/shapes-{digest}.png`), with the page name in object metadata. The version is the file's `lastPublished` for published boards and the persisted room snapshot's R2 etag for shared files, so republishing or editing rotates every key. A cache hit in the `MCP_DATA_BUCKET` bucket returns without capturing again, and with the cluster index in place it returns without rendering at all — the key still cannot be built before the cluster ids are resolved, but resolving them no longer costs a render.

   **The access check in step 2 gates this read, not just the render.** These keys carry no viewer dimension, so a private board cached for its owner is a single object that anyone naming the right board id would otherwise be handed. Gating the read rather than adding a viewer to the key is also the cheaper of the two fixes: a viewer dimension would multiply the object count by distinct viewers and turn one shared render into one render per caller.

4. On a miss, the worker mints an HMAC-signed render token (`renderTokens.ts`) carrying the board identity, the resolved `pageId`, the requested shape ids, and render parameters, expiring in `THUMBNAIL_RENDER_TOKEN_TTL_MS` (60s). The measure render in step 3 mints one the same way with `mode: 'measure'`, and runs through Browser Run's `/content` instead of `/screenshot`: the page writes its result into its own HTML (`THUMBNAIL_MEASURE_RESULT_ID`) after clearing everything else, and the worker reads it out of the response; both carry the access gate the board resolved under, and `render`-access tokens are recorded as minted — see "Rendering every board". Page enumeration is capped at `MAX_THUMBNAIL_PAGES` (40), so `pageCount` and the addressable ordinals stop there on very large boards. The worker also sends the records the render page needs inside the screenshot request (`addScriptTag`), built by the same function the snapshot route answers with (`thumbnailSnapshotBodyFor`), and the page reads them instead of fetching. A pushed render draws the snapshot the worker read before the capture began, so the snapshot route's render-time rechecks in step 5 (the `pageId` still existing, a shared file's gate) never run for it: a page or board deleted during the capture still renders. The access checks in step 2 still gate building the push. The exposure is the seconds between that read and the screenshot, not the token's 60s. The token is still minted, because the page fetches whenever nothing was pushed. A pushed capture that times out is retried by the queue like any other failure, pushed again. A request over the binding's 32 MiB RPC message is refused and fails the render; no board comes near it. The page itself waits for an announced push for as long as the capture lasts, with no timer of its own. The render route's CSP allows inline script for this, on that route only. The page reports which way it got its records as `acquired:push|fetch` on `render_page_timings`. The snapshot route re-checks that `pageId` still exists at render time: a page deleted inside the token's window fails the render rather than returning a different page's image under the original page's name.
5. The worker calls the Browser Rendering `/screenshot` Quick Action through `env.BROWSER.quickAction`, targeting `{MCP_SCREENSHOT_RENDER_ORIGIN}/__thumbnail-render?token=...`. The render page (`apps/dotcom/client/src/pages/thumbnail-render.tsx`) exchanges the token for snapshot data at `GET /api/app/thumbnail-render/snapshot`, which verifies the signature and expiry before returning records, schema, and render params. Published boards read a frozen R2 snapshot; shared files read the live persisted room snapshot from R2 (`env.ROOMS`) and re-check their gate here, not just when the token was minted, so a board deleted during the token's window stops resolving. This applies only to a page that fetches; a pushed one is checked once, before the capture (step 4). The page selects the requested `pageId`, fits the camera to the signed shape ids (or the whole page's content when none are signed) with margins once fonts and image assets have settled, exports with `editor.toImage`, and then displays that PNG as a full-viewport `<img>` and sets `data-thumbnail-ready` — so the screenshot captures the exact export rather than the live editor canvas. Any failure (bad token, snapshot load, export, image decode) sets `data-thumbnail-error` instead. The Quick Action waits for _either_ terminal marker and captures `body[data-thumbnail-ready="true"]`, which only exists on the success path — so a failed render returns as soon as it errors rather than holding Browser Run capacity for the whole timeout. The render and settle budgets (`THUMBNAIL_RENDER_TIMEOUT_MS` 45s, `THUMBNAIL_SETTLE_TIMEOUT_MS` 10s) live in `@tldraw/dotcom-shared` so the worker's deadline and the page's can't drift.
6. The screenshot response body is the PNG bytes. The worker writes them to the shape set's cache key in R2 (for future hits) and returns two MCP content items: a text item with the page name, followed by the image.

### OG images (queue-backed async rendering)

`GET /api/app/social-preview/:prefix/:slug/image` (`:prefix` is `p` for published boards or `f` for shared files) serves a 1200x630 light-theme, content-fit PNG for use in `og:image` tags. The crawler HTML that references it is the existing worker route `/app/social-preview/:prefix/:slug` (`getSocialPreview`, which Vercel routes crawler user-agents to), which puts the board name in the title and bounces human visitors back to the board. It only emits the board `og:image` (and `summary_large_image`) when the board resolves through the same gate the image route applies; for private, deleted, or unpublished boards it names the static site-wide preview image directly, since pointing at a board image route that has nothing to serve would only cost the crawler a redirect to reach the same file. The request path never invokes Browser Run:

The route is a **pure read** — two questions and nothing else:

1. **Is the board publicly viewable?** Resolved through the same gate as the MCP tool: published, or shared via link. Private, deleted, unpublished, or unknown boards get the default tldraw OG image (see the fallback below). This is checked on every request, which is what keeps an unshared board's image unreachable even though the image itself is never deleted.
2. **Does a thumbnail exist?** If so it is served, whatever its state, with `max-age=300` and the object's etag. That is the only thing the version affects — a mismatch is logged as `stale` and served anyway, because an old picture of the board beats the generic tldraw logo, and there is no "too stale to serve". Otherwise, the default-image fallback with `max-age=60`.

**The lifetime is chosen from the share gate, not from cost or freshness.** R2 reads are a rounding error next to rendering, and unfurl platforms cache a card their own side for days whatever we send, so neither pushes the number around. What the lifetime does decide is how long an image can be served without the gate in step 1 being consulted — and since nothing deletes a board's image when it stops being public, that gate is the only thing keeping an unshared board's thumbnail off the internet. So it is minutes rather than the hour it used to be, `stale-while-revalidate` is absent (it would extend serving a day past expiry, the same objection the default-image redirect already answers), and an `etag` with `if-none-match` support makes the resulting revalidations cheap: a cache that still holds the current bytes gets a 304, and every one of those re-runs the gate.

The route is registered with `.all`, because crawlers probe with HEAD before (or instead of) GET: a HEAD gets the same cache headers from an R2 `head` but never reads the body.

**It has no rate limiting, and it enqueues a render in exactly one case.** It used to do both generally. The general enqueue was pointless in the way that matters: unfurl platforms resolve a URL's card once and reuse it for every repost, so the crawler that triggered the render has already cached the default by the time the render lands — a viral link can be fetched once and shown thousands of times, and none of those views come back here. The render was real work whose result nobody fetched. Making the image exist _before_ the board is ever shared is the job of the publish and edit triggers below, not of the request that discovers it missing. With that gone, the per-board limit and the one-hour minimum refresh age that bounded it went too, along with `getOgImageAge`.

What remains is a **repair for published boards with no image at all** (`repairMissingPublishedImage`), and it exists because the two kinds are not symmetric in how many triggers they have. A shared file re-asks on every persist that advances its document clock, so an ask lost to a queue failure or to a pending marker left behind by an earlier one is made good by the next edit. A published board has exactly one trigger — the publish effect — and its snapshot is frozen, so nothing ever edits it into asking again: one lost ask leaves that board's card generic until somebody republishes. The repair fires only on a total miss (never on a stale image), only for `published`, and on HEAD as well as GET since some crawlers only ever probe. It does not contradict the paragraph above — it is not trying to serve the request that triggers it, it is being the thing that asks when nothing else will.

Because it is the one render ask an unauthenticated request can cause, it is bounded twice. The pending marker dedupes it while a job is alive, and a **repair cooldown** (`OG_REPAIR_COOLDOWN_MS`, 1 hour) bounds it after one dies: when a crawler-triggered job burns its whole retry budget, the give-up arms a per-board cooldown that the repair consults before enqueueing. Without it, the give-up clearing the pending marker would let the next crawl re-arm a full retry chain immediately — a published board that deterministically fails to render (a huge board that times out, say) would cost a chain of captures every ~4 minutes for as long as anything an attacker controls fetched its URL. With it, such a board costs one chain per hour. Only the crawler-reason give-up arms the cooldown, and only the repair consults it, so a publish-triggered render that fails transiently still gets one immediate repair on the next crawl, and a genuine republish renders straight away regardless. The publish trigger also _clears_ the cooldown, because an in-place republish reuses the slug: the cooldown is evidence about the snapshot that failed to render, and it must not outlive that snapshot and suppress the new one's repair. A republished board that still cannot render simply re-arms it on the next crawler give-up.

3. The queue consumer (`ogImageQueue.ts`, dispatched from the worker's `queue()` handler) re-resolves the board at render time under `access: 'render'`: a board deleted or unpublished while queued is dropped without rendering, an unshared one still renders (see "Rendering every board"), and the version is re-read so bursts of enqueues coalesce into one capture of the newest content. It loads the snapshot to pick the first page that _has content_ (so a board with an empty first page still unfurls with a meaningful image), mints a render token with `camera: 'content'` and that `pageId`, screenshots it through the same `env.BROWSER.quickAction` path as the MCP tool, and writes the PNG to the cache key the route reads. If the snapshot can't be read it fails there and then rather than paying for a capture that would fail on the render page for the same reason. If no page has content it skips the capture and deletes the board's image, so both routes fall back (the OG route to the site-wide default, the board view to its placeholder) instead of serving a blank card or a picture of content that has since been erased; the next edit that draws something asks again. Genuine transient failures retry up to three times with backoff, then drop. There is no capacity check: thumbnail rendering is uncapped (see "Request limits").

#### Default-image fallback

A board with no usable cached image is sent to the site-wide default (`/social-og.png`, 1200x630, the size the `og:image:width`/`height` meta advertises) with a **302**. The worker does not proxy those bytes: the default is a static asset on the client origin and already cached at the edge, so serving it here would put worker egress in front of every unfurl of an unrendered board. The redirect carries `cache-control: public, max-age=60` with no `s-maxage` and no `stale-while-revalidate`, so nothing pins it under a board's permanent image URL once the real render arrives. Telemetry records it as `not_rendered_yet`.

**The cost is a generic card, not a broken one.** The crawler follows the redirect and gets a valid image — the tldraw logo rather than the board — and then caches that card for days. So what matters is not how the empty case renders but how often it is reached, which is what the publish and edit triggers are for. What remains exposed is a board shared within the debounce window of its first edit, or one dormant since before this shipped.

### Keeping the thumbnail current

Nothing renders on crawler demand any more, so a board's thumbnail has to exist before its first share. Two triggers make that happen, both enqueueing onto the same queue and consumer, and both subject to the same re-resolve and version check at render time. The board version moves on any edit, so a second check follows it: the image also stores a `contentVersion` taken over the records the render page would draw (`getOgImageContentVersion`, over `sliceSnapshotForRender`), and when that hasn't moved — the edit was to another page — the consumer keeps the image, restamps its `version`, and spends no Browser Run (`cache:unchanged`). Every queue message carries a `reason` (`publish`, `edit`) that rides through to telemetry; `crawler` survives in the union only as the fallback for messages enqueued before the field existed.

- **Publish.** `publishSnapshot` (the outbox publish effect in `utils/publishSnapshots.ts`, run by `TLFileEffectProcessor`) enqueues a render right after it writes the frozen R2 snapshot, so a published board's image is being made before its link is pasted anywhere. `unpublishSnapshot` deletes the cached image and pending marker instead — the one outbox effect that touches a thumbnail. **Unsharing has no effect of its own**: every board renders whether shared or not, and the share gate is applied at serve time, so there is nothing derived from a board's public state to tear down when it goes private.
- **On edit.** `TLFileDurableObject.persistToDatabase` schedules a render on a persist that actually advanced the document clock. The only states that skip are `legacy` and `deleted` (see "Rendering every board"); shared and private boards both render. There is no sampling and no staleness window — a persist means the board's saved content genuinely differs from what the cached thumbnail shows, which is exactly when a re-render is warranted.

  **The ask is debounced, not throttled.** Each persist pushes the render deadline out by `OG_RENDER_DEBOUNCE_MS` (60s), so a board renders once its editing _settles_ rather than on a cadence while it is still being drawn on — which is what a thumbnail is for. `OG_RENDER_MAX_WAIT_MS` (5 minutes), measured from the first persist since the last render, stops a board that is never left alone from never rendering. The arithmetic lives in `utils/ogRenderDebounce.ts` so it is testable without standing up a durable object; the object supplies the clock and the alarm.

  **The durable alarm is the deadline**, not an approximation of it. Every persist re-arms it, so the two can never disagree and an eviction loses only the in-memory copy: the alarm still fires at exactly the time the debouncer chose, and the board renders once, when it should.

  This replaced a cheaper scheme where the deadline moved in memory and the alarm was left where it was, re-arming itself on each fire. That wrote storage about once per debounce window instead of once per persist, but it meant the alarm was only a _lower bound_ on the deadline — so an evicted object woke early, rendered, and then rendered again when editing actually settled. The cost moved rather than grew: an alarm write per persist (7.5/min for a continuously edited board), against far fewer alarm **invocations**, since the alarm no longer fires mid-session purely to push itself further out. Ten minutes of unbroken editing goes from ~20 wake-ups to 2 — the two renders themselves. `ogRenderDebounce.test.ts` pins both halves.

  `pendingSince`, the max-wait anchor, is still in memory only. Losing it to an eviction restarts the five minute window, which can delay a render but never duplicate one.

- **The debounce is the rate control; the pending marker is not.** `OG_PENDING_MARKER_TTL_MS` (5 minutes) reads like a render interval but isn't one — the consumer deletes the marker as soon as a render lands, so on a healthy board it never lives out its TTL. It is a single-flight that stops a second ask being queued while one is in flight, plus a crash ceiling. The TTL is sized above a job's worst-case retry chain (three captures at the full 45s timeout plus 30s and 60s of backoff, ~3.75 minutes) so the marker cannot lapse while its job is still alive — a lapse would let a second job for the same board overlap the first and clobber its render token record. A test pins that inequality. The 45s per capture is enforced, not assumed: the quick action's navigation and settle timers are per-phase and would sum to roughly twice it, so the worker abandons a capture at the single budget (`abandonAtRenderTimeout` in thumbnailRender.ts). To change how often a board renders, change the debounce.

  **The marker drops asks rather than deferring them,** which matters because nothing upstream retries one. The debouncer resets the moment it fires and neither caller reads the enqueue result, so an ask turned away is simply gone. A capture takes seconds, so an ask landing during one hits this: without help, the board would keep a thumbnail that predates whatever prompted that ask until something happened to ask again.

  What covers it depends on the board kind, because the two kinds differ in whether anything re-asks. A **retry** needs nothing either way — every delivery re-resolves before capturing, so a later attempt picks up the newest content by itself. A **shared file's** dropped ask is deferred by construction, in two halves: a debounced fire's ask is only turned away while a job's marker is alive, which puts its persist a full debounce (60s) before the marker's clear, while the image whose write performs that clear read its snapshot at most a capture (45s) plus the write before it — so the content the ask wanted is already in the image; and a max-wait fire, the one ask the debounce doesn't bound, lands at or past the marker's TTL, because the fire that enqueued the job reset the debouncer's window and the marker's expiry is stamped from that fire's own clock reading — so the enqueue's R2 round trip cannot push the expiry past the window it opened. Tests pin both inequalities. The follow-up render that used to sit on top of this was roughly a fifth of shared-file queue captures in production (measured 2026-08-11 via the `followup` telemetry blob) and bought none of it: on a settled board it merely relocated the render the debounced ask was about to do, and on a still-moving board it rendered a mid-edit state the next debounced render superseded. A **published board** is the kind with no second ask — its snapshot is frozen and nothing edits it into asking again — so a completed render re-resolves afterwards and enqueues a follow-up if the version moved under it (`enqueueFollowUpIfBoardMoved`, `published`-only). A job that gives up permanently clears the marker rather than letting it lapse, so the next ask is acted on immediately.

  The deferral stops at that give-up, though: a job that burnt its retry budget wrote no image, so the asks its marker turned away while it was failing deferred into nothing — a board whose editing stopped during that window keeps its stale thumbnail until the next edit. A residue, not a regression: the follow-up only ever ran after a successful capture, so it never covered the give-up path either.

  Follow-ups deliberately **do not chain**: a board republished without pause would otherwise render continuously — the exact cost the debounce exists to avoid. The ceiling is one extra render per triggered render.

#### Why a debounce and not a throttle

This started as a 30s leading-and-trailing throttle. Measurement killed it. Production runs **~555 persists/min across ~359 boards active in a 10 minute window** — a mean gap between a given board's persists of roughly **39 seconds**, which is _longer_ than the 30s window. A throttle whose window is shorter than the gap between events suppresses almost nothing: its leading edge fired on nearly every persist, so render volume tracked persist volume rather than the interval it was nominally set to.

The debounce is a better fit in shape as well as cost. Cost, for a board edited without pause (verified in `utils/ogRenderDebounce.test.ts`):

| Mechanism                        | Renders per 10-minute editing session | Isolated burst |
| -------------------------------- | ------------------------------------- | -------------- |
| None                             | 76                                    | 1              |
| 30s throttle                     | ~20                                   | 1–2            |
| 1/min rate limit                 | 10                                    | 1              |
| **60s debounce + 5min max wait** | **2**                                 | **1**          |

Note the right-hand column: on a bursty board — which the 39s mean gap says is the common case — every mechanism costs the same one render. The debounce is not a saving there; it is a saving on the heavy tail of sustained editing, and it renders the _finished_ burst rather than its first stroke.

Sizing what remains: Browser Run allows 60 new browser instances per minute per account. With a debounce, spend scales with **editing sessions**, not persists and not wall-clock windows, so the quantity to forecast is distinct shared boards starting an editing session per minute. Both inputs — the link-shared fraction `f` and the session shape — now ride on `persist_success` (`blob3` and `index1`), so they are Analytics Engine questions rather than database ones. See "Open questions", and "What it costs" for what the answer is worth in dollars.

### The board view read

`GET /app/file/:boardId/thumbnail` (`getBoardThumbnail.ts`, public path `/api/app/file/:boardId/thumbnail`) is a third way a stored thumbnail reaches someone — no Browser Run, and no public gate. A Clerk session (cookie, or the session JWT as a bearer) goes to `getAuth`; an OAuth access token (`typ: at+jwt`) goes to `getMcpTokenAuth`, the same check the download and sync socket accept an agent's token through, so it serves both tldraw.com and a caller holding an OAuth token on a user's behalf. Routing on `typ` means each request is verified once. Refusals are a plain 401, not the MCP endpoint's challenge, whose resource metadata describes that endpoint rather than this one.

**The gate is the point.** The OG route resolves under `access: 'public'`, because it answers strangers and crawlers. This route resolves through `resolveSharedBoardForUser`, the function the MCP server uses to admit a caller to a board: a file the caller can read resolves under `access: 'render'`, and anything else falls back to the published-slug arm under `access: 'public'`. That per-caller resolution is the only reason a private board's thumbnail can be served at all.

A hit is the stored PNG with `cache-control: private, no-cache` and the R2 etag, so a caller revalidates each use for the price of a 304 and every revalidation re-runs the access check. Every miss is a 404 — no such board, not the caller's, nothing drawn yet, or never rendered — so the route is not an existence oracle for file ids, and the caller draws its own placeholder rather than the tldraw-branded default card. A throw from Postgres or R2 is a 500, reported under `board_view`, so an outage is not drawn as a wall of placeholders.

It never asks for a render: that would turn listing boards into a render per tile. Both kinds of miss are counted (`source: board_view`, `failure: board_empty` or `not_rendered_yet`), which is the miss rate that will decide whether to backfill. Images are served at their stored 1200×630; shrinking them to tiles is a follow-up.

### Request limits

Thumbnail rendering has **no global cap**, deliberately. It is our own derived artifact, triggered by things that already happened (a publish, an edit persisting) rather than by anything a caller can drive, so a global rate limiter there would only ever mean "serve a stale thumbnail to save a render we intend to do anyway". The queue consumer performs no capacity check at all.

What bounds it instead is per-board: the render debounce in front of the edit trigger (`OG_RENDER_DEBOUNCE_MS`, with `OG_RENDER_MAX_WAIT_MS` as its ceiling). That is a freshness rule rather than a budget — it does not know or care what the rest of the system is spending — so total thumbnail spend scales with the number of boards being edited at once. See "Keeping the thumbnail current" for how it is sized against Browser Run's account limits, which are now the real ceiling.

Worth being explicit that **no per-board mechanism can cap total spend**, because total is `active boards × per-board rate`. Cloudflare's rate limit binding cannot close that gap either: limits are applied per Cloudflare location, so a single global key gives `limit × locations`, not `limit`. The levers that actually bound the total are Browser Run's own account limits and raising them.

The MCP tools have no limit in this pipeline, because they don't use it: they work in the caller's own tab. Every tool that goes through the board's durable object shares a per-account budget instead, `MCP_TAB_PER_USER_RATE_LIMIT`, because everyone on the board shares that object. `search_boards`, `create_board` and `rename_board` keep budgets of their own, because those bound Postgres and writes. See `config.ts`.

The thing to watch instead of a cap is Browser Rendering's own account limits: a render can hold a session for the full 45s `THUMBNAIL_RENDER_TIMEOUT_MS`, so sustained edit volume is bounded in practice by concurrent-session and new-session-per-minute limits rather than by anything in this worker. Browser Rendering bills by browser duration, so thumbnail spend now scales with editing activity. `fetch-screenshot-metrics.ts` (below) is how that gets watched.

### What it costs

Quick Actions bill [**duration only**](https://developers.cloudflare.com/browser-run/pricing/) — $0.09 per browser hour beyond the 10 hours a month Workers Paid includes. The per-concurrent-browser charge applies to Browser Sessions, which this pipeline does not use, so concurrency is a limit here rather than a line item. A capture that fails on a `waitForTimeout` is not charged at all, which means telemetry's wall-clock `double3` is an upper bound on the bill rather than the bill.

**What it costs today, measured.** The Browser Run dashboard (Compute > Browser Run) for July 2026: **15.22 browser hours across 8.75k Quick Action requests**, all of them `Screenshot` against `www.tldraw.com/__thumbnail-render`, no Browser Sessions at all. Volume was near zero until about July 20 and has run at **~1,000 captures and 1.6–2.6 browser hours a day** since — call it **0.7 renders/min**, against a **$0.47** bill for the month and a **$4–6/month** run rate if that holds. This is the pre-branch pipeline: the edit trigger is not deployed, so what is being measured is publish- and crawler-driven rendering only.

**Those hours are all thumbnails.** Browser Run reports one account-wide figure that both surfaces land in, but the buckets separate them: `dotcom-mcp-data-preview` holds **0 objects**, and the production `dotcom-mcp-data` bucket does not exist yet. Since every MCP capture writes exactly one object and its key carries the board's content version, an empty bucket is an unused surface — so the whole 8.75k is the OG pipeline, and the MCP tool's share of the bill is currently zero. That also makes the object count the standing way to split the two later: MCP captures over the last 30 days are just the object count in that bucket, since the lifecycle rule expires them on exactly that schedule.

The useful number that falls out of it is the **mean capture: 6.3 seconds** (15.22h / 8.75k). That is what the forecast below is priced at, rather than an assumption, and it is worth re-deriving the same way whenever these figures move — two dashboard numbers divided by each other.

At that 6.3 seconds, one render is **~$0.00016 of browser time** and **~$0.000018 of everything else**: three R2 class A writes (the pending marker, the render token record, the PNG — deletes are free), roughly seven class B reads across resolve, cache check, snapshot load and token check, three queue operations, and a couple of worker requests. So ~$160 per million renders against ~$18 for the machinery around them, and the only quantity worth forecasting is the render count.

**Renders scale with editing sessions, and the session shape is now measured.** [PR 9708](https://github.com/tldraw/tldraw/pull/9708) put `index1` (the durable object id) on every file DO event in production, which is exactly what open question 2 needs: `persist_success` rows carry a per-board key, so a board's persists can be bucketed by time and the runs between them counted. Replaying the debounce's own rules over a 30 minute production window (`blob1 = 'persist_success'`, `blob2 = 'production-tldraw-multiplayer'`, grouping by `index1`, splitting a board's persists wherever the gap exceeds `OG_RENDER_DEBOUNCE_MS`, and adding one render per `OG_RENDER_MAX_WAIT_MS` a run survives):

| Quantity                                    | Measured                                  |
| ------------------------------------------- | ----------------------------------------- |
| Boards persisting in the window             | 553                                       |
| Persists                                    | 521/min (independently confirms the ~555) |
| Editing time                                | 69.5 board-minutes per minute             |
| **Renders — sessions settling**             | **34–51/min**                             |
| **Renders — `OG_RENDER_MAX_WAIT_MS` fires** | **0.3–4/min**                             |
| **Total**                                   | **~37–51/min, ~54,000–74,000/day**        |
| Browser hours/month                         | 2,800–3,900                               |
| **Browser Run $/month**                     | **$250–350**                              |

The range is sampling, not uncertainty about the mechanism: Analytics Engine thins high-volume indexes, and a thinned timeline splits runs that were really continuous, so the raw count is an upper bound. The low end divides each board's gaps by its own `_sample_interval` before applying the 30 second rule. Both ends assume nothing — they are the branch's constants applied to production timings. **Call it $250–350/month and plan against ~$300.**

Two things fall out of the measurement that the model got wrong:

- **Renders per persist is 0.07–0.10.** The debounce suppresses about 90% of persists, which is the claim in "Why a debounce and not a throttle", now with a number on it.
- **Editing is far more fragmented than assumed.** The median session spans **8–12 seconds** and the p90 spans 86–216 seconds; in a 10 minute window, 105 of 251 persisting boards persisted exactly once. Sessions are short bursts, not the multi-minute stretches the estimate assumed, which is why the render count is close to one per board-editing-visit.

One caveat on the figure: `persist_success` on `main` carries no `sharedState`, so these counts include `legacy` and `deleted` rooms that the trigger skips. The measurement is an over-count by that fraction, and this branch's `blob3` is what nets it out.

#### The two constants only work as a pair

The same replay run over six hours (3,507 boards) against a grid of both constants, in renders/min and Browser Run $/month:

| Debounce ↓ / max wait → | 5 min           | 10 min      | 15 min      | off         |
| ----------------------- | --------------- | ----------- | ----------- | ----------- |
| 30s                     | 35.7 · $240     | 32.1 · $216 | 31.3 · $211 | 30.5 · $205 |
| **60s (current)**       | **32.3 · $218** | 26.7 · $180 | 25.1 · $169 | 23.3 · $157 |
| 120s                    | 32.0 · $215     | 24.4 · $164 | 22.0 · $148 | 19.0 · $128 |

Read along the first column: at a 5 minute max wait, quadrupling the debounce from 30s to 120s saves almost nothing (35.7 → 32.0). The reason is mechanical — merging two bursts into one longer session pushes that session past `OG_RENDER_MAX_WAIT_MS`, so a settle render is traded for a max-wait render, and `OG_RENDER_MAX_WAIT_MS` puts a floor under what the debounce alone can achieve. The savings live on the diagonal: 60s with a 10 minute max wait is ~25% fewer renders, 120s with 15 minutes is ~38% fewer.

The debounce is at 60s and the max wait stays at 5 minutes, which buys roughly 10%. That is a deliberate choice rather than the cheapest point on the grid: a board edited without pause keeps a five minute old thumbnail rather than a ten minute old one, and the cheaper cells are available whenever spend matters more than that.

**Raising the account limit is still worth doing, and the grid is why.** Browser Run allows 60 new browsers/min. The mean is ~32 renders/min at the current constants, but the limit applies per minute and the distribution has a tail: p99 is ~47/min and the busiest minute observed reached 71–75/min — most likely a wave of rooms persisting together after a deploy or an eviction, which is exactly the shape that breaches a per-minute limit. `enqueueFollowUpIfBoardMoved` no longer adds to it: follow-ups are `published`-only, and publish renders are a rounding error next to the edit volume. So the debounce change moves the mean but barely touches the peak, and the peak is what the limit sees. Past the limit the spend stops growing and the failure rate starts — a rejected render retries three times holding its pending marker, so overload amplifies rather than backs off. **Ask for the increase before the deploy**, and watch renders/min against 60 from the first hour.

**Render page egress is plausibly larger than the browser time, and is not Cloudflare's.** Every capture is a cold browser loading `/__thumbnail-render` from the client origin: the lazy route chunk, the editor bundle, fonts, and whatever image assets the board contains. At a nominal 2 MB transferred that is ~2 TB and a few hundred dollars per million renders — so at the measured ~60,000 renders/day it is ~3.6 TB and **~$540 a month, more than the browser time itself**, and on a different bill. The transferred size of one render is worth measuring before trusting the magnitude, and it is the one cost that can be cut without touching thumbnail freshness.

Two smaller lines, both fixed rather than per-render:

- **~$24/month of durable object alarm writes.** `scheduleOgRender` calls `setAlarm` on every persist and [each `setAlarm` is one row written](https://developers.cloudflare.com/durable-objects/platform/pricing/#sqlite-storage-backend) — ~24M rows/month at $1.00/M. This is the cost the alarm-is-the-deadline design deliberately took on, and it is paid whether or not a render results. See "Keeping the thumbnail current" for what it buys.
- **R2 storage is a rounding error.** The `og/…` keys carry no version, so it is one object per board: the production `thumbnails` bucket currently holds **4.71k objects in 404 MB** (~86 KB a thumbnail, plus the zero-byte markers and token records), which is well under a cent a month. Growth is bounded by board count rather than by render volume, so rendering every board on every edit does not move this line. The `mcp/…` keys do accumulate, which is what their expiration rule is for.

The MCP tools add nothing here: they work in the caller's tab and no longer spend Browser Run.

If this needs to come down, in order of leverage: shrink what the render page loads, which is the largest line and costs no freshness at all; then raise `OG_RENDER_MAX_WAIT_MS` alongside the debounce, since the grid above says neither constant does much alone; then cap the render rate outright with the dedicated queue described in "Follow-up work". Prioritising by `sharedState` — a longer debounce for private boards than for shared ones — is the option that goes below the floor of one render per board-editing-visit without capping anything, and the durable object already knows which is which at trigger time.

### Telemetry and monitoring

Telemetry is two events in the `MEASURE` dataset, split by concern: the cache is a request-level question and Browser Run spend is a session-level one, and one request can hold zero, one, or two browser sessions (a cluster screenshot on a cache miss measures _and_ captures), so no single row can answer both cleanly.

**`mcp_shared_board_screenshot` — one row per request or queue delivery.** All four surfaces write it with the same blob layout, so one dashboard covers everything; the source blob distinguishes `mcp` (the tool), `og` (the OG image route), `queue` (the async consumer), and `board_view` (the board view read) — kept apart from `og` because the two surfaces have different cache populations and different callers, and folding them together would make the OG hit-rate panel unreadable. Rows record cache status, failure reason, rate-limit decisions, a hashed caller, and the trigger that asked for the render. Cache status is `hit`/`stale`/`miss` when the PNG cache was consulted (plus `unchanged` on queue rows whose board moved but whose drawn records didn't) and `none` when it was not — every info-tool row (those tools have no cache), and screenshot requests refused before the cache read (bad input, rate-limited caller, unresolvable board). A hit-rate-by-source panel should exclude `cache:none`; that is what keeps it reading cache health rather than refusal volume, and what keeps the MCP number comparable to the OG one. Rows carry **no board identity at all** — no index, no slug, no hash, no derived id (see below). Two dimensions are deliberately kept low-cardinality: the failure reason is always a bounded reason code (`invalid_input`, `not_found`, `board_empty`, `page_not_found`, `cluster_not_found`, `shape_not_found`, `rate_limited_user`/`board`/`global`, `board_not_viewable`, `not_rendered_yet`, `snapshot_read_error`, `board_lookup_error`, `browser_failed`, `browser_timeout`, `empty_render`, `not_configured`, `render_error`), never raw `error.message` text; and the hashed caller is written only on **rate-limited** rows — every other row carries `caller:none`. That is deliberately narrower than "any failure": cardinality is about distinct values rather than row count, and most failures are routine model mistakes (a wrong board id, a stale cluster id, a page that moved) that nearly every caller makes eventually, so gating on failure would let the distinct-caller count converge on the number of users. Rate limits fire rarely and only for callers worth naming, which is the question the blob exists to answer. The caller is a hashed **user id** on the MCP surface, which requires authentication; it was a hashed client IP before that, and holds the same blob position so the dashboard panels reading it did not move. The OG surfaces have no caller and always write `none`. Column layout: `blob1` event name, `blob2` worker name, `blob3` source, `blob4` cache status, `blob5` failure reason, `blob6` rate-limit decision, `blob7` hashed caller (or `none`), `blob8` render trigger (`crawler`, `publish`, `edit`, or `none` on the surfaces that have no trigger), `blob9` follow-up state (`true` for the delivery a completed render enqueues because a `published` board — the only kind that follows up — moved during its capture, `false` for a trigger-requested queue delivery, `none` on the surfaces that have no follow-up concept), `blob10` cluster index status (`hit`/`miss` on the three clustering tools, `none` everywhere else — its own dimension rather than folded into `blob4`, because the two caches save different things and one blob mixing them would make either hit rate unreadable), `double1`/`double2` output width/height, `double3` and `double4` always -1 (durations moved to the session event; the sentinels hold these positions so historical rows — which carried capture durations in `double3` — and the panels reading later positions keep their meaning), `double5` rate-limit allowed (1/0), and no `index1`.

**`browser_run_session` — one row per browser session actually created**, written at the render choke point rather than by each surface, so a session cannot exist without landing on this ledger. `count()` is the number of sessions; `sum(double3)` is the spend. Column layout: `blob1` event name, `blob2` worker name, `blob3` source (`mcp` or `queue`; the OG route and the board view read never create sessions), `blob4` mode (`measure` for the clustering tools' geometry render, `screenshot` for a capture), `blob5` outcome (`ok`, or the session-level failure codes `browser_failed`, `browser_timeout`, `empty_render`, and `page_error` for a measure whose page marked `data-thumbnail-error`, with the page's message in the Sentry event — a session that died still spent its duration), `blob6` render trigger (as above), `blob7` page reach (`reached` when the render page fetched its snapshot during the session — every session that produced a capture, and the dead ones whose page ran before stalling; `unreached` for a dead session whose page never called home, which is Browser Run or script delivery rather than the page; `unknown` where there was nothing safe to ask — no bucket, or a `public` MCP capture, whose token outlives its cleanup and so is never stamped — and for a dead pushed session with no stamp, since a pushed page never fetches), `blob8` capture (`live`, `export`, or `none` on measures), `blob9` transport (`push` when the worker sent the records in the request, `pull` when it left the page to fetch them), `double1`/`double2` viewport width/height, `double3` the session's wall-clock ms, `double4` the browser ms Browser Run billed (`X-Browser-Ms-Used`; 0 for a session that died before a response or ran on the local dev service — `double3 - double4` is queueing and transfer), `double5`–`double9` what the board held: record count, shapes on the rendered page, image and video assets, and the width and height of the top-level shapes' bounding box from their stored positions and sizes, `double10` the push script's length in characters (0 when nothing was pushed), `double11` the full-resolution megapixels of the image assets the rendered page's shapes use, each counted once (what decoding the originals would cost; the render page draws resized copies, and resized first-frame stills of animated images, so this is the load it avoids). The content columns are how render time and failure get correlated with content without any board identity: numbers carry no cardinality, and they are bucketed at query time. No caller and no board identity, deliberately: abuse analysis lives on the request event, and the no-board-identity rule below applies here too.

One event outside that dataset matters for sizing: `persist_success` (same `MEASURE` dataset, written by `TLFileDurableObject.logEvent`). It fires on exactly the event that triggers a thumbnail render, so it carries what sizing that render needs: `index1` the **durable object id**, `blob3` the board's `sharedState` (`shared`, `private`, `unknown` for an app file whose record hasn't loaded, `legacy` for a non-app room, `deleted` for a deleted file), and `double1` the retry attempt count. It is written by `getBoardRenderState`, the same method that gates the render, so a board the trigger skips can never be counted as one it renders.

The index is stamped centrally in `writeEvent` for every file DO event, not per call site. Analytics Engine samples by index, so a board that persists rarely keeps data points instead of being sampled away inside the volume of a busy one, and since it has no `uniq()`/`count(distinct)`, distinct boards means `GROUP BY index1` and counting the returned rows.

It is the durable object id rather than the board slug on purpose: `idFromName` is one-way, and for an app file the slug _is_ the authority of `tldraw.com/f/<id>`, so writing it to an account-readable dataset exported to Grafana would put working capabilities in telemetry. Resolving in the useful direction still works from a slug you already hold, via `env.TLDR_DOC.idFromName('/r/' + slug)`.

Only `persist_success` carries that index. The screenshot events deliberately carry none (see "No board identifier leaves this pipeline"), so the two datasets cannot be joined and renders-per-persist is two aggregate counts divided by each other rather than a per-board number.

The one-way-ness is also why `sharedState` has to be recorded at write time rather than recovered later: the dataset cannot be joined back to a file row. Postgres could not answer it anyway — it knows which files are shared, not which are being edited. See "Open questions".

Bounded reason codes say _that_ a board stopped rendering, never _why_, and every one of these surfaces deliberately swallows its own errors (the OG route falls back to the default image, the snapshot route 404s, the MCP tools return a tool error, the queue retries or drops, and the board view read turns a failed lookup into a 500 and a session lookup that throws into a plain 401, so a Clerk outage looks exactly like a caller who sent no cookie — these reports are what tell those apart). So each swallow point also reports the underlying error to Sentry through `reportSwallowedError` (`thumbnailShared.ts`), tagged `thumbnail_surface` with a closed set of values: `og_route`, `og_queue`, `thumbnail_snapshot`, `mcp_board_info`, `mcp_screenshot`, `mcp_board_search`, `mcp_screenshot_cache_write`, `mcp_cluster_index_read`, `mcp_cluster_index_write`, `board_view`. `mcp_screenshot_cache_write`, `mcp_cluster_index_read`, and `mcp_cluster_index_write` are never caller-visible failures — the tool answered — but each means a cache stopped absorbing what it exists to absorb, so the tools are back to spending Browser Run on every call. Reporting rides on the handler's `waitUntil` and is itself failure-proof — a missing Sentry env var must never turn a degraded-but-fine response into a 500.

#### No board identifier leaves this pipeline

**No board identity is written anywhere but `mcp_server_tool_call`**, which records each tool call's raw arguments (see [Authentication on the MCP server](#authentication-on-the-mcp-server)) — not to any other telemetry, not to a log line, not to a Sentry event. Not the slug, not a hash of it, not a derived durable object id. For a link-shared file the slug _is_ the file id, and `tldraw.com/f/<id>` is the capability to view a board somebody chose to share by link rather than publish; a one-way derivation avoids handing that out, but it is still a per-board dimension in an account-readable dataset, so the simplest guarantee is to record none.

Three routes out, and the third was the sharp one:

- **Telemetry** writes no `index1`. It briefly carried the board's durable object id so renders could be joined to the `persist_success` events that caused them; that join is gone deliberately, and with it the ability to say which board is failing from the dataset alone. These datapoints answer aggregate spend and failure-rate questions.
- **Sentry extras** carried raw `slug`/`boardId` at six call sites, then briefly a derived id. They now carry neither — only `kind`, `prefix`, `page`, `theme`, `attempts` and the like.
- **The request object** is no longer handed to `createSentry` at all. It passes one straight to Toucan with `allowedSearchParams: /(.*)/`, which records the full URL and every query parameter — and on these routes the URL is the sensitive part. `/app/social-preview/f/<id>/image` carries a link-shared file's id in its path, and `/api/app/thumbnail-render/snapshot?token=…` carries a signed render token, which is a live capability to read that board's entire snapshot until it expires. `reportSwallowedError` now takes only the method and user agent from the request; the `thumbnail_surface` tag already says which endpoint it was.

`TLFileDurableObject`'s render log had the same issue and now logs only the enqueue result — no slug and no derived id.

#### Reading a Browser Run failure

`422 Unprocessable Entity` is the status to expect from a failed capture, and on its own it says almost nothing. Cloudflare answers 422 for [every "the page did not cooperate" outcome](https://developers.cloudflare.com/browser-run/faq/): a page that crashed, a render that exhausted the container's memory, and any of the [Quick Action timers](https://developers.cloudflare.com/browser-run/reference/timeouts/) expiring. Our own render page marking `data-thumbnail-error` arrives as one too, because the capture selector (`body[data-thumbnail-ready="true"]`) exists only on the success path — that is the design working, and it is indistinguishable by status from the cases that aren't.

What separates them is the response body, so `runRenderSession` reads it and throws a `BrowserRenderError` carrying the status, Cloudflare's own message (its `errors[].message`, truncated), the wall-clock duration, and the timeout budget. Two things follow:

- **`classifyScreenshotFailure` splits 422 into `browser_timeout` and `browser_failed`** from that body, falling back to "did the call spend essentially the whole budget" when the body names no timer. It used to classify on `error.message` alone, which for a Browser Run failure never contains the word "timeout" — so every timeout was filed as `browser_failed` and the dashboard's timeout rate was structurally always zero.
- **The specifics reach Sentry as event context, not as the message.** Sentry groups on the message, so it stays exactly `Browser Rendering screenshot failed (<status>)` and the varying parts ride on `browser_render_status`, `browser_render_detail`, `browser_render_duration_ms`, `browser_render_timeout_ms`, and `browser_render_reason`. Putting the detail in the message would shatter one recurring issue into a stream of new ones.

The queue consumer reports **once per job, on the delivery that gives up**, rather than once per delivery. A board that fails deterministically fails all `OG_MAX_RENDER_ATTEMPTS` times, so per-delivery reporting filed three events for one problem. A failure that recovers on retry now reports nothing, which is correct — the render landed.

Telemetry goes the other way on purpose: **one datapoint per delivery, and a failed capture records its duration in `double3` like a successful one.** The split is that telemetry counts spend and Sentry counts problems — three deliveries are three lots of Browser Run and one problem. This used to write nothing at all on the retried deliveries and `-1` for the duration on the final one, so a failing board's spend was invisible on a path that has no cap and is watched only by this dataset. A delivery that bails before the capture (an unreadable or empty snapshot) still records `-1`, because it genuinely spent nothing.

If timeouts turn out to dominate, the knob Cloudflare points at is `actionTimeout` (default none, max 5 minutes), which bounds the capture itself rather than the page load; it is not currently set in `getThumbnailScreenshotRequestBody`.

`internal/scripts/fetch-screenshot-metrics.ts` queries the Analytics Engine SQL API and reports request volume, failure rate, timeout rate, cache hit rate, rate-limit blocks, and Browser Run render time per source (wall-clock `double3`, summed over rows that actually rendered — `double4` billed ms is not currently recorded, always -1):

```bash
CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_ANALYTICS_API_TOKEN=... \
npx tsx internal/scripts/fetch-screenshot-metrics.ts --last 24h --worker main-tldraw-multiplayer
```

For alerting, run it with `--check` on a schedule (cron CI job or any monitor that can run a command); it exits non-zero when a threshold is breached:

```bash
npx tsx internal/scripts/fetch-screenshot-metrics.ts --last 1h --check \
  --max-failure-rate 0.2 --max-timeout-rate 0.1 --max-render-minutes 60
```

The API token only needs the "Account Analytics: Read" permission. Ad-hoc dashboard queries can use the same SQL API, e.g. failure breakdown over the last day:

```sql
SELECT blob3 AS source, blob5 AS failure, SUM(_sample_interval) AS requests
FROM MEASURE
WHERE blob1 = 'mcp_shared_board_screenshot' AND timestamp > NOW() - INTERVAL '24' HOUR
GROUP BY source, failure
ORDER BY requests DESC
```

## Configuration

The sync worker needs:

- `BROWSER` binding - the Cloudflare Browser Rendering binding, declared per environment in `wrangler.toml` (`[env.<env>.browser]`). The worker calls its `quickAction` Quick Actions method (`env.BROWSER.quickAction('screenshot', …)`) directly — no `@cloudflare/puppeteer`, no API token. This requires `compatibility_date` `2026-03-24` or later, which the deployed envs use; `[env.dev]` pins an older date the local workerd supports (see Local development). The dev binding is deliberately not `remote`, so plain `wrangler dev` (and the credential-free e2e stack) boots without a `CLOUDFLARE_API_TOKEN`; the binding is then a non-functional local one. Local dev therefore never reaches this binding at all — it renders through `LOCAL_SCREENSHOT_SERVICE_URL` instead (see Local development).
- `LOCAL_SCREENSHOT_SERVICE_URL` - development only. An HTTP screenshot service to use instead of the `BROWSER` binding, set in `[env.dev.vars]` to the client dev server's `/__screenshot` endpoint. Deployed environments leave it unset, which is what keeps them on Browser Run: the renderer is chosen by whether this var is set, not by an environment name, so an environment can only take the local path by configuring one.
- There is no kill switch. Any signed-in account with a valid token gets through. Taking the surface down means a deploy that removes the route.
- `MCP_SCREENSHOT_TOKEN_SECRET` (deploy var, GitHub secret) - HMAC secret for render tokens. Local dev uses the placeholder in `[env.dev.vars]`.
- `MCP_SCREENSHOT_RENDER_ORIGIN` - set in `wrangler.toml` for dev (`http://localhost:3000`), staging, and production. Preview deploys have no `wrangler.toml` entry, so `deploy-dotcom.ts` injects the preview's own client origin (`https://${previewId}-preview-deploy.tldraw.com`) as a deploy var.
- `MCP_SERVER_URL` - the MCP server's public URL: the resource identifier advertised in protected resource metadata and pointed at by the `WWW-Authenticate` challenge. **Not** compared against an incoming token — Clerk stamps no `aud`, so there is no audience binding to check; see "Authentication on the MCP server" for what stands in for one. Set in `wrangler.toml` for dev, staging, and production; previews have no entry, so `deploy-dotcom.ts` injects `https://${previewId}-preview-deploy.tldraw.com/api/app/mcp` as a deploy var. Left unset it would be derived from the request's own `Host` header, which is acceptable for local dev and tests only — see `getMcpResourceUrl`.
- `THUMBNAILS` R2 bucket binding - board thumbnails / OG images (`og/…` keys) and their pending markers. `thumbnails-preview` in dev/preview/staging, `thumbnails` in production.

### The render worker's page

Renders the `thumbnail_render_worker` flag sends to the private render worker (`apps/dotcom/render-worker`) load the render page from that worker, not from the client. `page.vite.config.ts` builds the client's `thumbnail-render` entry into the worker's static assets on every `wrangler dev` and `wrangler deploy`, so the page and the worker that drives it ship together, and a route on the app host (`staging.tldraw.com/__thumbnail-render*`, `www.tldraw.com/__thumbnail-render*`) hands the page and its assets to the worker, ahead of the client. The page's URL is the one the client served it at, so its origin, CSP and image loading are unchanged, and the worker has no workers.dev host. Local dev is the exception: it captures through the client dev server.

The page has to be served from a tldraw host. The SDK licenses the editor by hostname, and an unlicensed editor unmounts itself five seconds after it mounts, which is inside the time a heavy board takes to render. That rules out handing Browser Run the page as `html`: such a page loads at `about:blank`, which has no hostname and is not a secure context, so no license key can be verified there either. The page is the worker's only public surface; rendering is still reached only through the `RENDER_WORKER` binding.

### Why two buckets

The MCP tools no longer write `mcp/…` screenshots, so `MCP_DATA_BUCKET` is unbound and its objects expire on their lifecycle rule. What follows is why the two were split, kept because the `og/…` reasoning still holds.

Both key spaces used to live in `thumbnails`, separated only by prefix. They were separate buckets for two reasons:

- **Retention.** The two caches want opposite lifetimes:
  - **`og/…`** keys (`og/{kind}/{slug}/{theme}.png`) carry no version, so each render overwrites the same object in place and a board costs exactly one object for as long as it exists. Nothing accumulates and nothing deletes one, and the current thumbnail must outlive any lifecycle window — so `THUMBNAILS` gets **no expiration rule**.

    That is also why the key holds nothing but the board and the theme — in particular **not the output dimensions**. This key is the image's sole address, so anything in the path that can change re-addresses every board's image at once and strands the old objects permanently, since there is no lifecycle rule to sweep them. A size change is a replacement rather than a second object, so it belongs in the object's metadata, which overwrites in place. The trade is that a size change serves old-sized images as fresh hits until each board next renders, because the stored `version` tracks board content, not render parameters.

  - **`mcp/…`** keys include the board's content version (`mcp/{kind}/{slug}/{version}/{w}x{h}/{theme}/page-{n}.png`), so every edit strands the previous object and the set grows without bound. A pure regenerable cache, so `MCP_DATA_BUCKET` gets an **expiration rule**.

A prefix-scoped lifecycle rule on a single bucket would also work (`wrangler r2 bucket lifecycle add` takes a prefix positionally), and has the nice property of ageing out the existing backlog in place. It was rejected because a future rule added without a prefix, or with a typo'd one, would silently delete every board's live thumbnail, and R2 expiration has no undo. Separate buckets make that mistake impossible.

#### Nothing deletes a rendered image

Whether an image is deleted when a board stops being publicly viewable depends on which key it is, and the two are **not symmetric**:

- **`og/shared_file/{fileId}/…` is kept.** Its key is the file id, which never changes, so it stays useful for as long as the board exists — an owner-facing surface behind auth wants it, and switching the link back on makes it an immediate cache hit rather than a cold render. Unsharing clears only the pending marker.
- **`og/published/{publishedSlug}/…` is deleted on unpublish.** It depicts a published _snapshot_, and unpublishing destroys the thing it was a picture of. Its key is the published slug rather than the file, so leaving it would strand an object that a regenerated publish link could make permanently unreadable — nothing would ever read or overwrite it again. `deleteOgImage` is scoped by the board passed in, so unpublishing cannot touch the same board's file-keyed image.

The queue consumer applies the same rule when it drops a job for a board that no longer resolves. The one exception is a board with no content on any page: its image is deleted whatever its kind, because it depicts content the board itself no longer has.

The argument for keeping the file-keyed half: an unshared board's thumbnail does depict content that is no longer public, but the image is not public because it exists — it is public because a route serves it, and every route that does re-checks its own gate on every request (`resolveThumbnailBoard` in `getOgImage`; `resolveSharedBoardForUser` in `getBoardThumbnail`, see "The board view read"). An unshared board's image is already unreachable while it sits in R2.

Keeping it means the board view read — an owner-facing surface behind auth — can use the image a board already has, instead of it having been thrown away the moment the board went private. The `og/…` keys carry no version, so retaining them costs one object per board and does not accumulate.

`deleteOgImageCache` is therefore now `clearOgImagePendingMarker`, which drops only the `.pending` marker. That part is still load-bearing: a marker left behind would dedupe away the next legitimate enqueue after a reshare, or after the render that failed.

**Hard deletion is where both halves go.** `TLFileDurableObject.appFileRecordDidDelete` — the same cleanup that removes the room snapshot, the edit history and the published history — deletes the file-keyed image, the published-slug image, the pending and repair-cooldown markers, and every render token record under both boards' prefixes (listed rather than addressed directly, since the keys are per surface and, for MCP, per page and theme). Neither reason for keeping an image survives here: there is no board left to reshare, and no snapshot left to depict. It matters more than tidiness reads, because these keys carry no version, so each board owns exactly one object in a bucket that has **no lifecycle rule and must never get one** — an image left behind by a deleted board is an object nothing will ever read, overwrite, or sweep. MCP screenshots need no equivalent: their keys carry a content version and their bucket expires them.

### Rendering every board

Thumbnails are generated for **every** board, not only publicly viewable ones, so an owner-facing surface (a workspace or project view, behind auth) always has a current image to show. Sharing is a condition of _serving_, not of _rendering_.

That is expressed as an explicit access level, `ThumbnailBoardAccess`, required at every call site of `resolveThumbnailBoard` and `loadBoardSnapshot` rather than defaulted — a default would be wrong for half of them, and silence is the wrong way to choose a gate:

- **`access: 'public'`** — every anonymous-facing surface: the OG image route, the crawler HTML (`getSocialPreview`), both MCP tools when the board is a published one, and the board view read's published fallback, which `resolveSharedBoardForUser` resolves under when the per-caller check refuses a board. A published board must be published; a shared file must currently be shared via link (`isFileAnonymouslyViewable`). This is the only thing keeping a private board's thumbnail off the public internet, and it is re-applied per request rather than inferred from what is in R2 — necessarily, since nothing deletes an image when a board stops being public.
- **`access: 'render'`** — the queue consumer, the render page's snapshot route, the board view read, and the MCP tools once `hasReadAccessToFile` has admitted the caller for that file. Requires only that the board exists, is not deleted, is not a test file (`isFileRenderable`), and has persisted content.

  On the MCP path the per-user check is what stands in front of `render`, and it runs in the worker before the token is minted rather than at snapshot-read time. The snapshot route re-checks renderability but not the user, because the job carries no `userId` — so a caller who loses access to a board mid-capture still completes it. The exposure is bounded by the 60s token TTL and by the record below; signing a `userId` into the job and re-checking it on read would close it, at the cost of a database round trip on the render path.

Three gates moved together, and all three had to: the durable object's edit trigger (which skipped anything not `shared`/`unknown`), the consumer's `resolveThumbnailBoard`, and `getThumbnailSnapshot`'s read. Relaxing fewer would have produced enqueues that were dropped downstream, or captures whose render page 404'd.

The durable object now skips only two states, and neither is about privacy: `legacy` (not an app file, so no board identity to render) and `deleted` (nothing worth depicting). `shared`, `private` and `unknown` all render.

**What this costs.** `GET /api/app/thumbnail-render/snapshot` previously refused anything not publicly viewable, so a leaked or forged render token exposed nothing that was not already public. It now serves a **private** board's full document — every shape. That makes the token load-bearing in a way it was not before, so two things guard it.

`THUMBNAIL_RENDER_TOKEN_TTL_MS` is **60 seconds**, down from five minutes. Sized against what the token is actually for: the render page fetches the snapshot in its loader, seconds after navigation, and nothing touches the token afterwards — settle, `toImage` and capture all run without it. So the window has to cover browser start plus navigation plus bundle load, not the whole render. The thing that would break a short TTL is not a slow render but Browser Run _queueing_ before the browser starts (new instances are limited to 1/second); at current volume that is three orders of magnitude away.

**A signature alone is no longer sufficient.** Every mint also records the token's hash in R2, and the route requires the record to be present (`recordMintedRenderToken` / `isMintedRenderToken`). A leaked `MCP_SCREENSHOT_TOKEN_SECRET` therefore stops being catastrophic: an attacker can forge signatures for any board, but without write access to our bucket the forgeries have no record and are refused before the board is read. The secret becomes one of two required factors rather than the sole authority over every private board's contents.

Three details of that worth knowing:

- **Only `render` jobs are recorded.** The access level rides inside the signed token: the MCP tool mints `public` for a published board and `render` for a file its caller may see, and the OG pipeline always mints `render`. A `public` job renders a board anyone could already fetch, so a forged token for one grants nothing and a record would buy no security.
- **Keyed per capture**, so records overwrite in place and the space stays bounded by content rather than by traffic. Nothing accumulates, so there is no lifecycle rule to add, and none must ever be added to this bucket.

  What counts as one capture differs by surface, because their concurrency does. The OG pipeline is single-flighted per board by the `.pending` marker, so its renders never overlap and one key per board is right (`render-tokens/{kind}/{slug}/og`) — a board's newest mint invalidating an older in-flight token is then intended, a fresher render superseding one already running.

  The MCP tool has no pending marker, and its per-board limiter deliberately allows two cache-missing captures a minute, so **two captures of one board would share a per-board key and invalidate each other** — as would an edit-triggered render landing during a capture. The loser fails its snapshot fetch with a 403, which surfaces as a generic `browser_failed`, indistinguishable from a real browser crash. So an MCP screenshot is keyed by what it draws: `render-tokens/{kind}/{slug}/mcp/screenshot/{theme}/{pageId}/{shapeSetDigest}`.

  A **measure** render has no content to key on — it exports nothing, and every measure of a page mints an identical job down to the hardcoded light theme — so it is keyed by its own token instead (`…/mcp/measure/{tokenHash}`). It has to be: the clustering tools all measure before they can do anything, so any two of `get_page_info`, `get_cluster_info` and `get_cluster_screenshot` running against one page would otherwise collide, which is the ordinary agent pattern rather than a rare race. A per-token key is the one thing here that would accumulate, so the measure deletes its own record when it finishes (`deleteMintedRenderToken`).

  Two residuals worth knowing. The _same_ MCP capture asked for twice at once still collides, and the later mint wins — the OG case again, one image rendered twice, costing a retry rather than a wrong result. And a token minted before the `surface` field existed is read as `og` and falls back to the old un-namespaced key, which is what keeps renders in flight across that deploy from 403ing on a record that was never going to be there.

- **Records are not deleted after a capture.** Expiry lives in the signed `exp` and is checked before the record is ever consulted, so a leftover record cannot extend a token's life. Deleting would tighten the window from `exp` to the render's duration — worth nothing against an attacker who cannot get a record written at all, and it would cost a `finally` and a third state to reason about.
- **A hash, in `customMetadata`.** The bucket never holds a usable credential, and checking one is a `head` rather than a `get`.

When `THUMBNAILS` is unbound (local dev, tests) the check is skipped, which degrades to signature-only verification — the level this replaces, not a hole beneath it. Every deployed environment binds it.

Still worth doing when the authenticated retrieval endpoint lands: serving the render page as inline `html` with the records embedded would remove this public route altogether.

Cost in Browser Run terms is not the constraint. The sizing here assumed ~30% of edited boards are link-shared, so rendering all of them is roughly 3.3x the previous volume — about 3 renders/min against measured production traffic of ~1/min and an account limit of 60/min.

### One-time ops setup

Before the first deploy of this feature:

1. Create the R2 buckets:

   ```bash
   wrangler r2 bucket create thumbnails-preview
   wrangler r2 bucket create thumbnails
   ```

2. Enable Browser Rendering on the Cloudflare account (the `BROWSER` binding needs it) and add the `MCP_SCREENSHOT_TOKEN_SECRET` GitHub secret, which signs render tokens.

Migration note: MCP screenshots previously lived under `mcp/…` in the `thumbnails` bucket, where nothing ever deleted them. Those objects are now orphaned — the tool reads and writes the new bucket, and the version in the key means nothing will ever hit them again. Clear them out with a one-off prefix-scoped rule (`wrangler r2 bucket lifecycle add thumbnails expire-legacy-mcp mcp/ --expire-days 1 -y`, removed once the prefix is empty) or by deleting the `mcp/` folder from the dashboard.

Second migration note: the OG key dropped its `{w}x{h}` segment, so anything already written as `og/{kind}/{slug}/1200x630/{theme}.png` is orphaned too. Bounded and small — one object per board ever rendered before this deploy, and each board rewrites at its new key on the next publish or edit — but nothing will read or overwrite the old ones, and this bucket has no lifecycle rule to sweep them. A prefix rule cannot match a middle segment, so clear them by listing and deleting the `og/` keys containing `/1200x630/`, or leave them and accept a fixed one-off cost. Do **not** reach for a lifecycle rule on `thumbnails` to do it.

Third migration note: the MCP buckets were originally named `mcp-screenshots-preview` / `mcp-screenshots`, after the one artifact they held rather than the surface that writes them. R2 has no rename, so the names above are fresh buckets. Nothing needs copying — the preview bucket was created but never written to, and the production one was never created — so the old preview bucket can simply be deleted (`wrangler r2 bucket delete mcp-screenshots-preview`) once this config is deployed.

## Local development

Start the dotcom app from the repo root:

```bash
pnpm dev-app
```

The dev-only fixture page renders allowlisted example snapshots without a worker, published file, or token:

```
/dev/browser-run-thumbnail?fixture=layer-panel&x=340&y=120&z=0.82&width=1200&height=630&theme=dark
```

Capture it locally without Cloudflare credentials:

```bash
pnpm --filter dotcom browser-run-thumbnail \
  --mode local \
  --base-url http://127.0.0.1:3000 \
  --fixture snapshot-example \
  --output tmp/browser-run-thumbnail/local-thumbnail.png
```

To capture through real Browser Run, use a preview/dev deployment or a tunnel (Browser Run cannot reach `127.0.0.1`):

```bash
CLOUDFLARE_ACCOUNT_ID=... \
CLOUDFLARE_API_TOKEN=... \
pnpm --filter dotcom browser-run-thumbnail \
  --mode browser-run \
  --base-url https://your-dev-or-preview-origin.example \
  --fixture layer-panel \
  --output tmp/browser-run-thumbnail/browser-run-thumbnail.png
```

When tunnelling with Vite's host checks, start the client with:

```bash
VITE_ALLOWED_HOSTS=your-tunnel-host.example pnpm --filter dotcom exec vite dev --host 127.0.0.1 --port 3000 --strictPort
```

### The local screenshot service

The full worker render path works under `pnpm dev-app`: `POST /app/mcp` with `tools/call` returns a real PNG, and the OG image route renders through its queue consumer the same way. Both go through the render page and the token-gated snapshot endpoint exactly as production does — the only substitution is the browser.

Local dev cannot reach Browser Run for two independent reasons. `[env.dev.browser]` is deliberately NOT marked `remote = true`, because a remote binding makes plain `wrangler dev` require a `CLOUDFLARE_API_TOKEN` that the credential-free process-compose stack does not have; and `[env.dev]` pins `compatibility_date` to `2025-06-05`, older than the `2026-03-24` `quickAction` needs, because that date is newer than the workerd bundled with our pinned wrangler. The second reason applies to `wrangler dev --remote` too, since it deploys with the same `[env.dev]` config, and dev's `MCP_SCREENSHOT_RENDER_ORIGIN` is unreachable from Cloudflare regardless.

So instead of a browser binding, `[env.dev.vars]` sets `LOCAL_SCREENSHOT_SERVICE_URL` to the client dev server's `/__screenshot` endpoint. The worker isolate cannot drive a browser, but the dev server is a Node process that already depends on Playwright, so a dev-only vite plugin (`scripts/vite-thumbnail-screenshot-plugin.ts`, `apply: 'serve'`, so it cannot exist in a built client) launches Chromium once and screenshots the render page on request. The worker sends it the same request body it would send Browser Run's Quick Action, so the wait strategy, capture target, and timeout come from `getThumbnailScreenshotRequestBody` for both and cannot drift. The plugin will only ever open `THUMBNAIL_RENDER_PATH` on its own origin — it discards the caller's host and fixes the path, so it cannot be pointed at an arbitrary URL.

This is not Browser Run: different Chrome build, different flags, no billing headers. It makes the local path work, and it is not evidence that a render will succeed in production — a preview deploy is still the check for anything Browser Run-specific, such as font availability in Cloudflare's fleet.

## MCP tools

```ts
search_boards({
 query?: string,  // words to match against board names, ORed, case-insensitive. omit to list the newest boards
 cursor?: string, // the nextCursor from a previous result, replayed with the same query. omit for the first page
})
// → { boardCount: number, nextCursor?: string, boards: { boardId: string, name: string, createdAt: string, updatedAt: string, source: 'owned' | 'workspace', workspaceName?: string }[] }

get_board_info({
 boardId: string,
})
// → { name: string | null, pageCount: number, pages: { index: number, id: string, name: string, hasContent: boolean }[] }

get_page_info({
 boardId: string,
 page?: number | string, // 0-based page index or stable page id (see get_board_info). default 0
 cursor?: string, // the nextCursor of a previous answer, for the same page
})
// → { name: string, bounds: Bounds | null, clusterCount: number,
//     clusters: { id: string, label: string, keywords: string[], numberOfShapes: number, bounds: Bounds | null }[],
//     nextCursor?: string }
//   Clusters come largest first; an answer stops at ~40K characters of clusters with a nextCursor, and
//   name, bounds and clusterCount repeat on every answer. Bounds is { x, y, w, h } in page space,
//   rounded to whole numbers; null when the render measured none of it

get_cluster_info({
 boardId: string,
 page?: number | string,
 clusterIds: string | string[], // up to 100; `clusterId: string` is still accepted
 cursor?: string, // the nextCursor of a previous answer, with the same clusterIds
})
// → { clusters: [...], nextCursor? }, one entry per id in the order asked: the cluster's label,
//   keywords, and its shapes: page-space pageX/pageY/pageRotation (an arrow's origin is its drawn
//   start, and it has no rotation), arrows' props.start/end as drawn plus
//   props.bindingFromId/bindingToId, props.w/h as drawn (a geo's h includes growY), and props with
//   rich text flattened to props.text. Draw and highlight shapes give their size and
//   props.pointCount instead of their segments. Every number rounded to thousandths, with angles in
//   radians. Refused if any id is unknown. An answer that would pass ~60K characters stops
//   part-way with a nextCursor; a cluster split across answers carries firstShapeIndex, where that
//   slice starts within the whole cluster

get_cluster_screenshot({
 boardId: string,
 page?: number | string,
 clusterIds: string | string[], // one or more cluster ids from get_page_info
 theme?: 'light' | 'dark', // default 'light'
 size?: number, // the longer side in pixels, 64 to 2560; default 2560
})
// → text (page name) + a PNG of those clusters, edge to edge at their exact aspect ratio. The
//   board is never enlarged more than 8x, so a small cluster comes back smaller than `size`
```

`search_boards` covers the same set the other four will open: boards in the caller's own workspace, boards owned by a workspace they can access files in, and boards shared with them by link that they have opened. That is the scope `hasReadAccessToFile` admits, and the relationship only runs one way — everything search returns must be a board the other tools will open, or a model finds a board and cannot interpret being refused it. A published board stays reachable by id; it is simply not discoverable by name.

**Two reads, ordered by when a board reached the caller.** The access gate has two arms with nothing in common but their answer, so there are two queries, merged in JS through `compareBoardSearchOrder` rather than unioned — that comparator is the single statement of this ordering and the eval harness already pages fixtures with it, so a `UNION`'s own `ORDER BY` would be a third copy to drift. They are issued sequentially because the pool is `max: 1`.

Workspace-owned boards are found by `file."owningGroupId"` — deliberately not through `group_file`, since `hasReadAccessToFile` reads `owningGroupId`, and `group_file` is list membership rather than ownership: `deleteWorkspace` removes those rows by design, and a file can outlive its links (see #10837). A missing link must never be able to hide a board you own. Link-shared boards are found the only way they can be: opening one writes a `group_file` row into the opener's **home** group while the file stays owned elsewhere, which `039_tighten_group_file_association.sql` permits and no other cross-workspace link, and unsharing deletes those rows (`034_fix_unshare_group_file_cleanup.sql`) so the guest set cannot outlive the access that justifies it.

**The sort key is arrival, not creation**, and each read takes it from wherever that lives. For a workspace board it is `file."createdAt"` — not a proxy for arrival but the same value, since `createFile` writes one timestamp into the file row and its `group_file` row alike. For a shared board it is `group_file."createdAt"`, the moment the link was opened. Both are immutable, which is what a keyset cursor needs. The workspace side is index-served by `052_file_search_index.sql`; the shared side is not yet — see below. That ordering is the point — under a creation sort, a board shared with you this morning but made in 2023 lands below everything you have made since. The one case the two diverge is a board _moved_ between workspaces, which keeps its original creation time rather than sorting by the move. Results report `addedAt` alongside `createdAt` so a model can see which is which, and `source` says how the caller reaches each board — `owned`, `workspace`, or `shared`. `shared` is deliberately not a flavour of `workspace`: the caller is not a member of the workspace that owns a link-shared board, so the owning workspace's name is withheld from those rows rather than handed to somebody who was given a link rather than a seat.

**The shared read has no index yet, deliberately.** Both the column it filters on and the one it orders by are on `group_file`, so a single index serves it — there just isn't one, and until there is it fetches every guest link the caller has and sorts them. Measured at production's shape against the heaviest guest-link count (233): 879 buffers, against **89 buffers and 22 rows** with an index on `group_file("groupId", "createdAt" DESC)`. Both are under two milliseconds, and the cost only stops scaling with link count once the index exists.

That index ships as its own deploy, and the reason is a deadlock rather than caution. The runner holds one transaction over every pending migration, so a run building indexes on both `file` and `group_file` holds the first while waiting for the second — and `moveFileToWorkspace` takes those two tables in the opposite order (`group_file` delete, then the `file` update). Reproduced on PG16: `40P01`, with the migration as the victim, so the deploy fails. No lock ordering fixes it, because the app is inconsistent with itself — `createFile` takes `file` then `group_file`. A run that locks only one of the two cannot be in the cycle at all, which is what separate deploys buy. So: `052` ships with the tool, the `group_file` index follows on its own.

It returns 20 boards to a page, ordered **newest-created first** — `file."createdAt"` descending, `file.id COLLATE "C"` descending to break ties — read from the `file` table alone, and pages with a keyset cursor rather than an offset, since an insert above the cursor shifts every later row and an offset would re-serve one board and skip another at the boundary.

The seek is written as a row comparison, `(file."createdAt", file.id COLLATE "C") < (:createdAt, :id)`, and that form is load-bearing: Postgres keeps the logically equivalent `createdAt < :c OR (createdAt = :c AND id < :i)` as a filter, so a late page walks every row above the cursor and discards it — page 500 of a 10k-board workspace read 9,901 rows to return 21, against 5 for the row comparison, which PG16 truncates to the leading indexed column and turns into `createdAt <= :c` as an index condition.

The cursor also carries the query that minted it, and a cursor replayed under a different query is refused rather than honoured. Without that, a model that pages and then narrows its query while passing the cursor on continues from row 20 of a set it never saw the start of, with nothing in the result to say so.

**Names come from `file.name`, in every tool.** That column is the board's name: `createFile` writes it, a rename rewrites it, and the tldraw.com sidebar, link previews and downloads read it. The snapshot's `document` record is only a mirror, which the room copies from the row when the row is _updated_ (`updateRoomForFileRecord`) and never at creation, so a board named when it was created reads there as unnamed until its row first changes in a way that notifies the room: a rename, a sharing or publishing change, a move to another workspace. The outbox trigger skips the `updatedAt`-only bumps that editing the canvas makes. `get_board_info` once read the mirror, and reported such boards as `null` while search showed their names. It now reads the row through the access check it already makes; only a board served as its published copy takes its name from that snapshot. The caller has no read access to the row there, and the copy holds the name the board was published under, which is what its viewers and link preview show. Publishing is a row update, so the room copies the row's name onto its `document` record before the snapshot is published, and that copy is never blank on a named board.

tldraw.com stores a name on every board it creates. One the creator did not name is stored under its creation time, formatted on the creator's device in their locale (`Wed 5:38 PM`, `mer. 10:51`); that text is the name every viewer sees, and a query matches it like any other. Only boards from before that default (January 2025) can hold `''`. Those come back with `name` empty rather than a stand-in title: tldraw.com titles them by creation date in the viewer's locale and timezone, neither of which a worker has, so any name invented here would be one the caller cannot see and no query could match.

`createdAt` rather than the obvious-looking `updatedAt`, and this is the part worth not undoing: **a keyset cursor cannot survive a mutating sort key.** A row whose key changes can move from below the cursor (not yet served) to above it (already passed) and then appear on no page at all. `005_update_file_trigger.sql` bumps `file."updatedAt"` on any column change, so under `updatedAt` a board edited while an agent is paging silently vanishes from its results. `createdAt` is written once — by the `createFile` mutator, and it sits in `immutableColumns.file`, with no trigger touching it — so only inserts and deletes move the set, which is exactly what a keyset handles. `updatedAt` is still returned per board, because "when was this last changed" is a thing a model wants; it is simply not the order.

Earlier revisions ordered by per-user recency, joining `file_state`. That join was the performance problem — a sort key reached through a left join and a `COALESCE` can never be index-ordered — and it is also the join that would have quietly widened the scope, since a `file_state` row exists for anyone who has opened a link-shared board. It is gone; don't reintroduce it.

Search has a budget of its own, because the cost it drives is Postgres rather than a browser session. Paging is now **index-bounded**: `file("owningGroupId", "createdAt" DESC)` (`052_file_search_index.sql`) serves the access filter and the ordering together, so each workspace's page is read in index order and stops — `LIMIT 21` saves work, not just transfer. Nothing indexes `name ILIKE '%…%'`, so a search term is still a filter applied to rows the index scan walks past: cost then scales with how far down the caller's boards the matches sit, and a term matching nothing walks their whole set.

**That part is behind a switch.** `MCP_SEARCH_NAME_MATCHING_ENABLED` gates name matching per environment — `"true"` on staging, `"false"` on production while the scan above is still being watched, and unset reads as on so previews, local dev and tests keep the full tool. Off, `search_boards` becomes a listing tool: it advertises no `query` and refuses one, rather than accepting a query and ignoring it. That distinction is the point — a model that asked for "roadmap" and received the account's twenty most recent boards would read them as twenty matches and open one.

**Why it took two edits, and what still sorts.** The index is usable only because the access predicate is a single equality, which it became when [#10391](https://github.com/tldraw/tldraw/pull/10391) removed the last user-owns-file paths. While the predicate was `file."ownerId" = :caller OR file."owningGroupId" IN (:groups)`, Postgres answered the top-level `OR` with a `BitmapOr`, whose output has no order, so the plan was a bitmap heap scan of everything in scope followed by a top-N sort whatever indexes existed. Measured on Postgres 16.14 against the real DDL and an 8000-board workspace, and re-measured after the merge: with the `OR` arm present the planner materialises ~8010 rows and top-N sorts them, and ignores this index entirely in favour of the existing `file_owning_group_id_idx`; with the arm gone and one workspace, the same query is an index scan plus incremental sort reading 22 rows for a 21-row page. **So don't reintroduce a top-level `OR` in the access predicate** — it silently un-indexes the ordering rather than failing anything. A caller in more than one workspace would produce `owningGroupId = ANY(:groups)`, which is not that single equality — a btree scan driven by an array key is not order-preserving before Postgres 17, and production runs 16 — so that case seq-scanned every board in scope and top-N sorted it: 30,000 rows for the first 21, measured across three 10k-board workspaces. The query therefore asks each workspace for its own page and merges them, `unnest(:groups) CROSS JOIN LATERAL (… LIMIT 21)`, which reads 63 rows for the same answer. The merge is correct because each arm takes a whole page: the global top 21 cannot contain a row missing from every workspace's own top 21. Every filter has to stay inside the arm for the same reason — one applied after the arm's `LIMIT` could empty a page that had more rows to give. The index deliberately stops at `createdAt` and leaves the `file.id COLLATE "C"` tiebreak to the incremental sort: the primary key already makes `id` unique, and ties on `createdAt` are rare.

**Its own limiter.** `MCP_SERVER_SEARCH_RATE_LIMITER` bounds `search_boards` at 120 calls a minute per account (`MCP_SEARCH_PER_USER_RATE_LIMIT`), separately from the create and rename budgets, because each bounds a different cost.

120 rather than something tighter because **paging is what spends this, not abuse.** The page size is fixed at 20, so a caller in an 8000-board workspace needs 400 calls to walk it, and an agent that reformulates a failed query spends a few more. A refusal mid-page has no good recovery either: a model cannot wait, so it retries or reports a partial answer as a complete one, which is worse than the load it prevents. Against that, the worst measured call is ~9ms of database time, so 120 a minute is about a second of database time per caller per minute. The refusal is written to the screenshot ledger as `rate_limited_search` even though successful searches are not — that ledger is the panel answering "who is being turned away", and a limit nobody can watch firing is the thing the per-user budget already had to be fixed for once.

What this does **not** bound is many accounts looping at once; that needs a global search limiter alongside it. Deliberately left until there is traffic to size it against, with `postgres_client_connect` volume from this surface as the signal.

Every tool accepts the id of a tldraw.com board the authenticated caller can see: the `:slug` of a file URL (`https://www.tldraw.com/f/:slug`) they own, can reach through its owning group, or that is shared via link. `get_board_info` also accepts the `:slug` of a published board URL (`https://www.tldraw.com/p/:slug`), resolved as a file first and a published slug second; the tools that work in a tab refuse one, because the room behind it holds the live file rather than the published copy. Deleted files and test files are refused, as is any board the caller has no access to; all of these answer the same "no board was found with this id" as an id that names nothing at all.

Each `get_cluster_screenshot` call renders one image, so an agent typically calls `get_board_info` once to enumerate pages (using `hasContent` to skip blank ones), `get_page_info` to list a page's clusters, then screenshots the clusters it cares about — one, or several together to see how they sit relative to each other. Each clustering call reads the page in the caller's tab, and nothing is cached; see "Working in an open tab".

The screenshot layer lives in the dotcom sync worker rather than the interactive `apps/mcp-app` canvas worker because it needs real tldraw.com published-file resolution and storage, not a live editor bridge.

### Working in an open tab

The clustering and screenshot tools need a running editor, so they run in the caller's own tldraw.com tab, which already has one with the board's fonts loaded. If the board isn't open, they answer with a message telling the agent to ask the user to open it. `get_board_info` and the other tools that need no editor work as usual.

```
MCP tool ──RPC──▶ file durable object ──custom sync message──▶ user's tab
    ▲                     ▲                                        │
    │                     └───POST /app/file/:id/tab-render/:job───┘
    └─ or a message saying what the user needs to do
```

Published boards can't be read this way, because the room behind one holds the live file rather than the frozen copy the tool was asked about, and nobody viewing the published page is in that room.

**What a tab produces is never written to a cache.** A tab is a client whose owner can POST anything, so a forged answer must only reach the agent of the person who forged it. So every call asks the tab again.

**Reads happen in the tab, not the room.** The tab resolves the page, measures and clusters it, and answers with a summary of every cluster plus full records for only the clusters the call named (`readMcpPage` in `dotcom-shared`). The room only relays the job. It used to serialize the whole document for each read, and because a durable object handles one thing at a time, that held up every collaborator on the board for as long as it took: about 175 ms a call on a 20,000-shape page, enough at five reads a second to push edit latency from 20 ms to over a second. Reads are live as a result, since a tab's store is ahead of the snapshot in R2, and the reply is sized to the answer rather than the page. The model-facing wording stays in `boardTools.ts`, and the eval harness builds the same read from a fixture snapshot (`readSnapshotPage`). `get_board_info` needs no tab and still reads the snapshot.

**Who gets asked.** The sessions of the calling user that set `?tabRender=1` on connect and signed in with a website session. The param is ignored on an OAuth token: an agent can join a room as the same user, and honouring it there would let one of a user's agents answer with a forged result to another. A teammate's tab is never asked. The object reads this straight off its hibernated sockets, so a call on a board nobody has open wakes neither the room nor the document.

**Open sockets lie.** A sleeping laptop or a frozen tab keeps its socket, and `clientTimeout: Infinity` means the room never drops it. Three things bound what that costs a call:

- Sockets that have not pinged for `TAB_RENDER_MAX_PING_AGE_MS` (90s) are skipped, read from the runtime's auto-response timestamp. That has to clear the once-a-minute timers of a hidden tab.
- A read goes to up to `MAX_TAB_RENDER_SESSIONS` (3) tabs at once and the first answer wins, so one dead tab can't sink a job another could answer.
- A tab acknowledges a job immediately, within `TAB_RENDER_ACK_TIMEOUT_MS` (1.5s).

The room resuming comes first and has its own limit, `TAB_RENDER_ROOM_TIMEOUT_MS` (1.5s), because an idle tab lets the object hibernate and a wedged boot would otherwise hang the tool call. Once a tab has acknowledged, it has the ack window plus `TAB_RENDER_WORK_TIMEOUT_MS` (5s to read, 8s to capture).

**The reply route takes no sign-in.** The job id is the capability: delivered to one socket, one per tab, and dead once the job ends. The worker mints each id as a random nonce and an expiry, signed with the room id (`tabRenderJobIds.ts`), and refuses an id that is forged, expired or for another room before it reaches the room's object, so a made-up id can't wake one. #11326 required the job user's Clerk session token as well, as a second line of defence in case a job id ever reached the wrong socket. It was dropped because a tab left idle for a few minutes, such as one sitting behind the agent's own window, usually had an expired token, and refreshing it took longer than the 1.5s ack window, so the tab answered nothing and the agent was told it wasn't responding. Visibility had nothing to do with it: Chrome still reported that tab as visible. The routing checks above are what keep a job id on the right socket. Anyone can reach the route, so after the signature it checks the declared size and that the job exists before reading the body, which keeps a stranger's bytes out of the room's object.

Once the room has booted, a job also only goes to a session whose current socket qualifies. Picking reads every hibernated socket, including ones a newer connection under the same session id has replaced, while the room sends to the newest one.

**Reads don't disturb the tab.** A capture computes an export frame rather than moving the camera, so the camera, page and selection never move. The worker sizes the image to the clusters' measured boxes, which the read reports as `detailBounds` (`getClusterScreenshotSize`), and the tab exports the shapes' own bounds edge to edge at the scale that fills it (`getEdgeToEdgeFrame`). The frame isn't held to the editor's zoom steps, so a cluster too wide for the minimum zoom is scaled down rather than cropped. A read works on any page. Its measure runs in time slices so a first measure of a large off-screen page doesn't block the main thread; clustering then runs in one go, bounded by `MAX_CLUSTERING_ATOMS`. A screenshot works only on the page in view, because the export draws the current page's rendering shapes. An export can't be sliced, so a tab also declines mid-drag and above a cost budget of `TAB_RENDER_MAX_EXPORT_TEXT_SHAPES` (200) shapes with text, where a shape without text counts as a fiftieth of one, since embedding label styles is most of an export's cost. It runs work one job at a time, in the same queue as batches of ops. Jobs are queued rather than declined, because agents routinely ask for several clusters at once; a screenshot re-checks the page and its shapes when its turn comes, and gives up after `MAX_QUEUE_MS` (5s), by when the worker has likely stopped waiting. An export that outlives `maxExportDelayMs` is declined too: past that delay it gives up on whatever it was waiting for, such as a slow image, and resolves with a valid PNG of an empty canvas.

**Hidden tabs answer, and pay for it.** Chrome clamps a hidden tab's timers to about once a second, and the export waits on a `sleep(0)` in `ExportDelay`, so a hidden screenshot costs seconds more than a visible one. A read doesn't wait on timers and isn't affected.

The `mcp_tab_render` event records each attempt: `mode` (`read`, `screenshot`, `apply_ops` or `user_state`), `outcome` (`page_read`, `page_not_found`, `captured`, `applied`, `user_state`, `no_tab`, `reload_needed`, `declined`, `room_timeout`, `ack_timeout`, `work_timeout` or `error`), `reason` for a decline, the `tool` that asked and the calling `client` family, and its duration in `double1`. `double2` is the wait for the room to boot, `double3` the time to the first reply from any tab (each -1 when the job never got that far), and `double4` the number of tabs asked. It carries no board or user identity. A reply the reply route turns away writes `mcp_tab_render_reply_refusal`, with why (`no_length`, `too_large`, `job_ended`, `invalid_json` or `invalid_reply`), the reply's status when it parsed, and its size in `double1`; `job_ended` is routine on reads, where the first tab to answer ends the job for the others.

### Editing in an open tab

`apply_ops` runs a batch of canvas ops (`apps/dotcom/client/src/tla/utils/canvas-ops/`) in the caller's open tab, as that tab's session, so the room authorizes the edit exactly as it would the user's own. It uses the same channel as the reads, so anything a tab can't do comes back as a message telling the agent what the user needs to do, such as open the board or switch to it. The batch is validated in the tab, which owns the op vocabulary, and is one undo step. The worker can't import the op schema without bundling zod, so `CANVAS_OPS_BATCH_JSON_SCHEMA` in `dotcom-shared` is a copy, held to the original by `canvas-ops/schema.test.ts`.

- **A write runs once.** It goes to one tab, and that tab applies a batch only after its `accepted` POST gets a 200. A frozen tab that wakes after the job ended gets a 404, and would otherwise replay old ops. A tab that froze after its claim was accepted drops the batch instead, because more than `MAX_QUEUE_MS` (5s) has passed since the job arrived.
- **It goes to the tab the user is in.** The most recently active of their tabs, from `lastActivityTimestamp` in their own tabs' presence, so "the selection" and "the page they're on" mean that tab. `get_user_state` for the caller does the same.
- **The tab has to count as visible.** A tab the browser reports as hidden, such as a background tab or a minimised window, declines with `tab_hidden`. A window behind another app usually still counts as visible, and writes there work. Its edits would wait for an animation frame before reaching the sync client, so a batch could report success and be lost if the tab were closed first, and the user couldn't watch it land.
- **Timeouts can't always say what happened.** Nothing acknowledged means nothing was applied, and the agent is told so. A timeout after a claim, the object failing partway, the tab hitting an error once validation passed (`apply_failed`), or a hidden tab's batch the server didn't confirm in time (`unconfirmed`) means the batch may have landed. A batch still waiting `MAX_QUEUE_MS` after it arrived is dropped, so its answer can't arrive after the job has timed out.
- **A keyed batch runs in one tab only.** An attempt the server hasn't confirmed may still be in its tab, which pushes it again on reconnect however late (a hidden tab only once it gets a frame), so no other tab can safely run it. With a `batchKey`, the file object stores a claim (`batchClaim:` in its storage, since it can hibernate between calls) naming the session it sends the attempt to, before sending it. A resend gets the cached result, `already_applied` if the key is in the room's document, or `batch_key_reused` for different ops. Otherwise it goes only to the claimant session, which answers from its own store: the tab writes the key into `document.meta` in the batch's own commit (outside undo history, one entry per key because sync patches `meta` one entry deep), so the key is there if the attempt is on the server or still waiting in that tab (`already_applied` or `unconfirmed`), and missing if the tab lost it to a reload or a refused push, in which case the tab applies the batch. If the claimant can't be reached the answer is `batch_unresolved`, and the agent is told to have the user bring the tab back, and not to send the ops under a new key unless the user closed it. A first attempt the tab says applied nothing frees the key; a resend never does. A day after a batch is known to have landed, the object drops its claim and clears its key from the document; tabs never clear keys, because one replaying an old batch must still find its key there. An agent that sent no key is told to check the board before sending again.
- **It waits for the user's drag to end.** Cancelling a drag rolls back to where it began, which would take the batch with it, so a tab declines mid-drag.
- **Only tabs that can edit are asked.** The object applies the same rule `onRequest` does before looking for a tab, so a view-only caller is told so rather than sent to open one. View-only sessions are skipped too, since a session keeps the mode it connected with; when that leaves no tab for a user who can edit, the agent is told to have them reload it. A batch naming a page the user isn't on is declined rather than applied to the wrong page, because ops place shapes on the page in view.

**Presence.** `get_board_users` and another user's `get_user_state` come from presence, with no round trip to a tab. Identity comes from each session's verified user id, never from the presence record, which any client can set, read-only guests included, and this is where it reaches an agent that can edit. Names are cut to 64 characters with control characters removed, and page and shape ids are dropped unless they look like ids. The caller's own `get_user_state` asks their tab instead, because a hibernating room clears `selectedShapeIds` from presence to fit its socket attachments, so a selection would read as empty after a pause.

### Protocol versions

`POST /app/mcp` serves two revisions of MCP at once: `2026-07-28` and `2025-11-25`. `2024-11-05` is no longer served — a client that asks for it during `initialize` is answered with `2025-11-25`, which is that handshake's own way of declining a version, and one that names it in an `MCP-Protocol-Version` header is rejected with `-32022` and the list of versions that are on offer.

The split matters because `2026-07-28` removed the handshake. There is no `initialize`, no session, and no `Mcp-Session-Id`: every request carries its own protocol version, in both the `MCP-Protocol-Version` header and `params._meta`. That header is what picks the era for a request, and the choice reaches only the response envelope and a few status codes — the tools underneath are the same code either way. Modern results carry `resultType: "complete"` and name the server in `_meta`; `tools/list` also carries `ttlMs` and `cacheScope` so clients can cache the tool list instead of re-fetching it. Legacy results carry none of that.

The modern transport also mirrors the routing-relevant body fields into headers — `Mcp-Method` on everything, `Mcp-Name` on `tools/call` — so that a gateway can dispatch without parsing the body. Where a header and the body disagree the request is refused with `-32020` rather than one of them being picked, because the disagreement is the whole problem: one value is what would run, the other is what the network already made its decisions on.

A missing version header is served as legacy rather than refused. Clients from `2025-06-18` on are supposed to send it and plenty don't, and a request without it is wire-identical to one with it, so rejecting would break working clients over a field this server doesn't need.

`server/discover` is the one call that answers whatever version it is asked under, including a version we don't serve: it exists so a client can find out what we speak, and gating that on already speaking it would be circular. `GET` and `DELETE` return 405 — they addressed the old standalone SSE stream and session teardown, which this server never offered and the current revision has removed.

### Authentication on the MCP server

Every request to `POST /api/app/mcp` needs an OAuth 2.1 bearer token, checked before the JSON-RPC body is read — `initialize` included, because MCP's flow expects the unauthenticated call to answer `401` with a pointer to the metadata, which is how a client learns it needs to sign the user in at all. There is no anonymous tier: the endpoint used to serve any caller that named a public board, and requiring a token retires that deliberately. What it buys is per-account rate limits instead of per-IP, attributable Browser Run spend, and the per-user board access check that lets the tools reach a caller's own private boards.

The pieces, all in `mcpAuth.ts`:

- **Clerk is the authorization server; this worker is only a resource server.** It never issues a token. sync-worker was already a Clerk consumer (`@clerk/backend`, `CLERK_SECRET_KEY`, `getAuth.ts`), which is what made this the shorter path — a standalone worker with no existing identity story would more likely want its own authorization server.
- **The authorization server is derived from `CLERK_PUBLISHABLE_KEY`, not configured separately.** The same key drives token verification, so the instance clients are sent to and the instance whose tokens we accept cannot drift apart. Two vars could, and the symptom would be every client completing sign-in and then being refused, with nothing in the logs to distinguish it from a bad token. `MCP_OAUTH_AUTHORIZATION_SERVER` overrides it if that is ever wrong.
- **Protected resource metadata is served at the origin** (`/.well-known/oauth-protected-resource/api/app/mcp`), per RFC 9728. This is why the worker has a **second route pattern** in `wrangler.toml`: it is otherwise routed only `www.tldraw.com/api/*`, and a client that fetches the metadata URL and gets the SPA's `index.html` never discovers the authorization server. That failure is silent on our side — it produces no request to log. The same trap exists in local dev, where the vite proxy needs the path and the preview server's SPA fallback needs to skip it.
- **Tokens are verified against the Clerk instance's JWKS, with `jose`.** Signature, issuer, lifetime (`requiredClaims: ['exp']`, since jose enforces only the claims it is told to) and token type. Not `@clerk/backend`'s `verifyToken`, which verifies Clerk _session_ tokens and refuses an OAuth access token on its header alone (`Invalid JWT type "at+jwt". Expected "JWT"`) — RFC 9068 requires `at+jwt` of an access token, so Clerk's authorization server and its own backend SDK disagree, and a resource server has to do this itself. [#10005](https://github.com/tldraw/tldraw/issues/10005) tracks the v2 SDK, which handles both.
- **`typ: at+jwt` is load-bearing, not pedantry.** It is the only thing separating an OAuth access token from a Clerk _session_ JWT: Clerk stamps no `aud` on either, so nothing can tell them apart by audience. A session token — `typ: JWT` — would otherwise be a valid bearer token here, which would make an ordinary tldraw.com website credential enough to drive this server and the consent step an agent walks a user through decoration.
- **There is no audience check, and its absence is deliberate.** RFC 8707 would bind a token to the resource it was minted for via `aud`, so a token a user granted to somebody else's MCP server could not be replayed here. Clerk does not implement it — it stamps no `aud` whether or not the client sends a `resource` parameter, so there is nothing to compare. What closes the hole instead lives on the authorization server, where the client registry is: with dynamic client registration off, **Only allow pre-registered clients to connect** on and **Block implicitly allowed clients** on — all three confirmed on the instance — a client nobody approved cannot obtain a token for our users at all. **That registry is the whole of the client-authorization story, it is dashboard state, and it is invisible from this repository** — no config entry, no test, no alarm. If any of it is turned off, a self-registered client can call this endpoint with a token its user consented to for something else entirely. Treat it as a standing invariant to confirm before enabling and to re-confirm after any Clerk change; a `client_id` allowlist in `mcpAuth.ts` is the belt to those braces if it is ever wanted, since the claim is on every token.
- **The endpoint and its metadata answer their own CORS**, and are registered ahead of the worker's origin allowlist. That allowlist protects _cookie_-authenticated routes; nothing here reads a cookie. A browser-context client — MCP Inspector on `localhost:6274`, a web connector fetching directly — is on no allowlist and never will be, and behind the check it got a bare `403 Not allowed` with no CORS headers, indistinguishable from "there is no MCP server here". `WWW-Authenticate` is exposed, since a client that cannot read the `resource_metadata` pointer cannot start the sign-in the `401` is inviting. Clients that send no `Origin` at all (Claude Desktop, `mcp-remote`, Cursor) were always fine, which is why this is easy to miss: testing with one of them proves nothing about the others.
- **Every tool call writes `mcp_server_tool_call`, with who called and what they sent.** It carries the `tool`, `outcome` (`ok` or `error`), a bounded `reason`, the client family, the raw `user` id and the raw `params` (the call's arguments as JSON, cut to 15,000 bytes so the datapoint stays inside Analytics Engine's 16 KB of blobs). `double1` is the duration and `double2` the arguments' full size in bytes, so a row with `double2` over 15,000 was cut. This is the one event that carries user identity, board ids and content; the others stay free of them.
- **A comment that lands writes `mcp_comment_write`.** It carries the `target` (`reply`, `shape` or `point`), `stored` (`saved`, or `queued` when the comment is on the board but hasn't reached Postgres, where `read_page_comments` reads), the client family, and the number of people mentioned in `double1`. A refused write is on `mcp_server_tool_call` with its reason, like any other tool error.
- **Refusals are on their own event.** `mcp_server_auth_refusal` carries a bounded `reason` (`no_token`, `invalid_token`, `unconfigured`), the client family, and the `route` that refused it (`mcp`, or `thumbnail` for an OAuth token refused by the board thumbnail route). Nothing else records them — `mcp_server_tool_call` is written by the tools/call dispatcher, which a refused request never reaches.
- **The protocol version floor moved up, and `2024-11-05` was dropped.** That drop is what made any of this possible: MCP had no authorization flow before `2025-03-26`, so a client held to the old version has no conformant way to obtain the token every request now needs. The server now serves `2026-07-28` and `2025-11-25` side by side — see [Protocol versions](#protocol-versions) for how an era is picked and what it changes.
- **Any signed-in tldraw.com account is let in.** The rollout was gated by an `mcp_server_access` allowlist flag; it was removed once the flag was open to everyone. A caller whose account has no rows yet (signed up on the consent screen) gets them created on its first request (`ensureMcpUserRows`).

**One thing to confirm before this is switched on.** Verification validates a **JWT** against the instance's JWKS. If the Clerk OAuth authorization server is configured to issue opaque access tokens instead, they cannot be verified this way at all — that needs `idPOAuthAccessToken.verifySecret`, which arrived in `@clerk/backend` v2, and this worker pins 1.23.7, where there is no OAuth token API. Clerk's **Generate access tokens as JWTs** toggle is on by default and is what keeps this path valid; check it when the instance is set up.

Client registration is the other thing to configure. Clients identify themselves with Client ID Metadata Documents (CIMD): a client's id is an HTTPS URL to a metadata document its vendor hosts, so there is no registration endpoint. Clerk supports this (beta, enabled per account) through **Advertise CIMD support**, **Only allow pre-registered clients to connect**, and **Block implicitly allowed clients** — all three on, with the clients we verify allowlisted. The last two are what make the first safe: advertising CIMD alone admits any client that connects, and the third revokes the ones Clerk auto-allowed on first connect. We don't support dynamic client registration because of security concerns; a client that requires it isn't supported until it updates. [`mcp-server-auth.md`](./mcp-server-auth.md) has the reasoning.

## Remaining follow-up work

- **Move thumbnail rendering onto its own queue and cap it with `max_concurrency`.** This is the only mechanism in this stack that bounds total render rate: per-board rules cannot (total is `boards × rate`), and Cloudflare's rate limit bindings apply per location. Because the consumer captures one screenshot at a time, the arithmetic is exact — at the measured 6.3s capture, `renders/min ≈ 9.6 × max_concurrency`, so 4 is ~38/min and 5 is ~48/min. Its real merit is the failure mode: a capped consumer defers, where an over-limit Browser Run call fails and retries three times, so a cap converts overload into queue depth rather than amplification.

  Two prerequisites, which are why this is a follow-up rather than a config line. **The queue has to be split first** — `tldraw-multiplayer-queue` also carries `asset-upload`, and `max_concurrency` is a per-consumer setting, so capping the shared queue would throttle uploads too. And **`OG_PENDING_MARKER_TTL_MS` has to be re-derived from the cap**: it is sized against a job's retry chain (~3.75 minutes) on the assumption that queue latency is negligible, which is true only while nothing throttles. Once depth can build, a message can wait longer than its marker lives, the marker lapses, the next edit enqueues a second job for the same board, and the two clobber each other's per-board render token record — adding load exactly when the queue is already behind. Either refresh the marker when the job starts or derive its TTL from the cap.

- Schedule `fetch-screenshot-metrics.ts --check` somewhere (cron CI job or an external monitor) and point a dashboard at the SQL queries above; the script and queries exist, the scheduling is an ops decision.
- Keep current-viewport screenshots, arbitrary shape selectors, and arbitrary URLs out of the MCP scope; boards stay limited to what the authenticated caller could already open in a browser.

## System map

The pixels come from `editor.toImage` on the render page. The worker calls the Browser Rendering `/screenshot` Quick Action through `env.BROWSER.quickAction`, which navigates the render page, waits for either terminal marker, and captures the success-only `body[data-thumbnail-ready="true"]` element (so `data-thumbnail-error` returns a render failure immediately instead of waiting out the timeout). The render page renders one page, exports it with `editor.toImage`, and displays that PNG as a full-viewport `<img>` — so the screenshot is the exact export. The screenshot response body is the PNG, which the worker writes to R2 and returns. No puppeteer, no API token, no page-side upload endpoint.

```mermaid
flowchart TB
    subgraph entry ["Entry points (sync worker)"]
        SB["search_boards<br/>(POST /api/app/mcp — Postgres only, no browser)"]
        BI["get_board_info<br/>(POST /api/app/mcp — no browser)"]
        OGR["GET /api/app/social-preview/:prefix/:slug/image<br/>(serves R2 cache only, never waits)"]
        SP["GET /app/social-preview/:prefix/:slug<br/>(crawler HTML: board name + og:image)"]
        BV["GET /api/app/file/:boardId/thumbnail<br/>(R2 cache read, access-gated, never waits)"]
        QC["Queue consumer<br/>og-image-render (async refresh)"]
    end

    subgraph warm ["Refresh triggers (ahead of the first crawler)"]
        PUB["publish effect<br/>(publishSnapshots.ts via TLFileEffectProcessor)"]
        SPEC["persist on edit<br/>(TLFileDurableObject,<br/>debounced 60s, 5min max wait)"]
    end

    SP -->|og:image references| OGR
    PUB -->|reason: publish| QC
    SPEC -->|reason: edit| QC

    SB --> PG[("Postgres: file<br/>owned or workspace scope, newest created first")]
    BI --> GATE["Resolve board + share gate<br/>(published or link-shared only)"]
    QC --> GATE

    GATE --> SNAP2["Load room snapshot<br/>(enumerate pages; board-info returns here)"]
    SNAP2 -->|name, page list| BI
    SNAP2 --> TOKEN["Mint HMAC render token<br/>(board identity, pageId, 60s expiry)"]
    TOKEN --> BR["env.BROWSER.quickAction<br/>(navigate → wait data-thumbnail-ready → PNG)"]

    BR --> PAGE["/__thumbnail-render (client render page)"]
    PAGE --> SNAP["GET /api/app/thumbnail-render/snapshot<br/>token → records + schema + render params"]
    PAGE --> EXPORT["setCurrentPage(pageId) · editor.toImage()<br/>content-fit · display as full-viewport img"]
    EXPORT -->|screenshot captures the img| BR

    BR -->|PNG bytes| WORKER["Worker writes R2"]
    WORKER --> R2[("THUMBNAILS bucket (og/… keys)")]
    R2 -->|serve cached| OGR
    R2 -->|serve cached| BV
```

### Follow-up work

The MCP/OG rework and the Browser Rendering binding migration described above are implemented. Since then:

- Done: the board image endpoint is `GET /api/app/social-preview/:prefix/:slug/image` (worker route `/app/social-preview/:prefix/:slug/image`), so the crawler HTML and its image share one route family.
- Done: `GET /app/og-html/:kind/:slug` and its Vercel route are removed. `getSocialPreview` supersedes it (board name in the title, human bounce-back), which also fixed the live bug where crawler-UA in-app browsers (WhatsApp, Pinterest) bounced back with the bypass param fell through the og-html stub (no redirect) and never reached the board, and made `SOCIAL_PREVIEW_DISABLED` a complete kill switch.
- Done: the shared thumbnail dimension constants (default 1200x630, clamp 200-1600) live in `@tldraw/dotcom-shared`; the worker and the client render page both import them.

Not doing:

- The render token's explicit viewport (`x`/`y`/`z`, used when `camera` is omitted) stays, even though every surface mints `camera: 'content'` and nothing exercises it in production. It was briefly removed as unreachable and put back. The token payload is short-lived and has no stored state, so dropping it costs nothing to undo _on the worker side_ — but the render page ships with the client and the worker deploys separately, so bringing it back would mean landing the client's handling first and waiting for that deploy before the worker could send one. Keeping it holds that door open for the price of three ignored fields.
- `useThumbnailPageSize` stays in `thumbnail-render.tsx`. It is load-bearing for the production render page, not dev-only: the render page displays the export as a full-viewport `<img>` and Browser Run takes a viewport screenshot of it, and the dotcom client has no global `body { margin: 0 }` reset (only `#root { width/height: 100% }` in `index.html`), so without the hook's `margin: 0` the browser's default 8px body margin would offset the image and the screenshot would show a white border and clip the bottom-right of every thumbnail.

## Headless rendering and shadow comparison

A second render backend is coming: the headless editor, a Worker that runs the real tldraw `Editor` with no browser — happy-dom for the DOM, a Rust/WASM layout engine (Blitz: Stylo + Taffy + Parley) for the text sizing a browser was otherwise required for, and resvg to rasterize the export. A warm render is ~100ms against Browser Run's ~750ms, on no browser and no per-concurrent-browser charge; on 40 staging boards its thumbnails differ from production's by a median 0.15% of pixels, against 0.02% for a local Chrome. It is early and unpublished, and its known gaps are the text tail (no fallback fonts yet, so CJK, Arabic and emoji draw with missing glyphs and can be sized wrong), HTML and embed shapes, and video first frames — the cases a browser has to keep.

Headless has two things it can replace, and they live on different surfaces, so each is proven against whatever it is replacing, on the surface that already runs it — not against one chosen reference:

| Operation      | Surface                  | Replaces              | Reference to diff               | Optimise for                                               |
| -------------- | ------------------------ | --------------------- | ------------------------------- | ---------------------------------------------------------- |
| **measure**    | MCP tool call            | the caller's open tab | the tab's returned measurements | **accuracy** — per-shape box deltas                        |
| **screenshot** | OG queue (render worker) | Browser Run           | the browser PNG                 | **performance** — pixel diff + `browserMs` vs `headlessMs` |

The split is forced as much as chosen. The render worker dropped `measure` when MCP moved into the open tab (#11416), so the only live measure is the tab's, and MCP is the only place to validate it. Screenshots run on both surfaces (the tab for MCP, Browser Run for OG); OG is where they are shadowed because that is where volume and cost make performance the question. Each shadow runs where its operation already does.

**Measure, on MCP, for accuracy.** `measure` is the whole reason for the WASM layout engine, and the open tab — the real app in a real browser — is the most authentic reference there is. The tab already measures and clusters the page and sends that back for the clustering tools (`mcpTabRender.ts`), so the reference is in hand; headless re-measures the same snapshot and the diff is numeric, sub-pixel box deltas straight against Chrome, no image. The shadow lives in sync-worker's MCP path, in `ctx.waitUntil` after the tab's answer has returned to the caller. Its caveat is the reference: the tab is the _caller's_ browser, so fallback-font text (CJK, emoji) is sized by whatever fonts that machine has — clean for tldraw's own fonts, noisy exactly where headless is already known to differ. It is also lower-volume and tab-dependent, so it samples the tab calls that succeed.

**Screenshot, on the render worker, for performance.** OG is where screenshots are generated at volume and where the cost lives — Browser Run billing and the render-page egress — so it is where headless's speed has to be proven, on real content. Browser Run is the clean reference (canonical fonts, the same render page) and it is already drawing for the queue job, so the reference is free; the shadow records both the pixel diff and the per-board `browserMs` vs `compareMs`, which is the performance case headless is making. Which boards are compared is the measure shadow's own `headless_shadow` flag, its percentage applied per board here where MCP applies it per user, read in sync-worker (where the flags live) and passed to the render worker as `shadow: true` on the screenshot request; MCP screenshots are never sampled. Serving from headless has its own switch; see "Serving from headless" below. Its caveat is framing: OG frames the first page with content, so the shadow exercises whole-page framing, not the cluster framing an MCP screenshot would want.

Both shadows share one shape, in their two homes. The primary returns on the critical path, and the headless render and diff run in `ctx.waitUntil` after the response is sent, so the caller's wall-clock is untouched (an RPC method's return resolves the caller's `await` at once while the worker's isolate stays alive to finish). The heavy work is the headless worker's, not the caller's. For screenshots the render worker makes one RPC to its `HEADLESS_WORKER` binding, `compare({ payload, reference }) → { ok: true, diff: { fair, strict } | null, headless: [w, h], reference: [w, h] | null, leftOut: { images, videos, characters } | null } | { ok: false, reason }`, and the headless worker renders, decodes the reference and diffs the pixels in Rust with the same pixel diff its test harness uses, without encoding its own render, and returns the two fractions with both images' sizes. Images of different sizes aren't diffed: `diff` is null, as it is for a reference that isn't a PNG. With no reference (Browser Run failed) it still draws, so the outcomes can be compared. It returns no timing — a Worker's clock stands still between I/O — so the render worker times the call: `compareMs` covers the whole call: the headless render, decoding the reference and the diff. A sample percentage bounds the cost; the whole path sits inside a catch with its own timeout, so a headless crash, a slow render or a decode error never changes the returned result or holds the isolate open.

```ts
async screenshot({ payload, telemetry, shadow }) {
  const browser = await renderWithBrowserRun(payload)    // the caller waits only for this
  if (shadow && this.env.HEADLESS_WORKER) {
    this.ctx.waitUntil(compareScreenshotInShadow(this.env, { payload, content }, browser)) // swallows every error
  }
  return browser
}
```

Both write one `render_shadow_compare` event, with an `op` dimension (`measure`/`screenshot`) and a `reference` dimension (`tab`/`browser_run`) so a single dashboard covers both, with no board identity, under the same rule as `browser_run_session`. The doubles are positional and mean something different per `op`, so every panel filters on it. The screenshot row is `blob3` `op:screenshot`, `blob4` `reference:browser_run`, `blob5` `outcome:` (`ok`, `headless_failed`, `browser_failed`, `both_failed`, or `compare_failed` when the call itself failed — most often a payload plus PNG over the 32 MiB RPC cap — which says nothing about headless), `blob6` `browser:` and `blob7` `headless:` (each side's own reason, or `ok`; headless adds `timeout` and `rpc_error`), and doubles `[fair, strict, browserMs, compareMs, records, pageShapes, mediaAssets, imageMegapixels, imagesLeftOut, videosLeftOut, charactersLeftOut]`, with -1 for a diff that wasn't made. The last three count what headless's picture lacks (images it couldn't fetch or read, videos, characters none of its fonts have), so a large diff can be put down to them without the board; they are -1 when headless gave none, and 0 on rows from before they were recorded. Four more, `[differingInImages, differingInHtml, differingInText, differingElsewhere]`, say where the fair difference is, as fractions of the picture that add up to `fair`: inside images and videos, bookmarks and embeds, text and labels, and everything else (-1 when headless gave none; absent on older rows). Each compared screenshot also writes up to five `render_shadow_shapes` rows, one per kind of shape its difference is most on: `blob3` `op:screenshot`, `blob4` `shape:` and the kind, the shape's type and tldraw's style values without colours (`geo dash draw · fill pattern · geo rectangle · size m`, fixed names only), and doubles `[rank, shapes, pixels, differing, fair]`, the last three fractions of the picture's pixels. They rank kinds of shape across boards; like every row here they carry no board identity, and one comparison's rows can't be told from another's. `blob8` `diff:` says why: `compared`, `reference_blank` (diffed, but Browser Run's picture is one colour where headless's isn't: Browser Run drew nothing, so the diff measures its failure), `size_mismatch` (both drew, at different sizes — likely a framing bug), `unreadable` (the reference isn't a PNG), or `none` (Browser Run or headless didn't draw). Only a diff over threshold stashes the pair to a debug bucket for a human to look at. That rebuilds the headless harness's numbers on live traffic, for bounded storage.

**Outcome agreement decides the cutover, not the diff alone.** A headless failure where the reference succeeded — `newer_schema`, `unknown_shape`, `image_too_large` — is the signal that routes that content to the browser in `headless` mode; correlating the diff against the content doubles is what says which boards headless is safe to own, and what the router keys on.

**If sampling's CPU or load ever bites, the screenshot comparison moves to a queue.** Stash the payload and primary PNG in R2, enqueue a reference (Queue messages cap at 128KB, so neither inlines), and a separate consumer runs `compare` at a controlled rate with retries, fully off the request's isolate. It costs an R2 write per sample and more plumbing, so it is the fallback for when `waitUntil` sampling proves too costly, not the starting point.

### Serving from headless

The `headless_thumbnails` flag (a percentage, 0 by default) has the headless editor draw the thumbnails Browser Run draws today. Like the shadow, it is read in sync-worker per board (`kind/slug`), so a board's thumbnail keeps the same renderer from one edit to the next, and only for OG and thumbnail renders, never MCP. It acts only on boards the render worker draws (`thumbnail_render_worker`), and is hidden from the admin panel unless both `RENDER_WORKER` and `HEADLESS_WORKER` are bound. sync-worker passes it as `headless: true` on the screenshot request.

The render worker asks the headless worker's `screenshot` first. Any failure, a thrown RPC, or no answer within 10 s falls back to Browser Run, so headless can cost a board time but never its thumbnail. Successful renders in the shadow took 6.1 s at p99 and 11.4 s at p99.9, times that include the diff, which serving doesn't do; the few slower than 10 s are boards Browser Run draws faster, so they fall back on purpose. A PNG that isn't one, or isn't the size asked for (the shadow's `size_mismatch`), falls back too, since a bad picture would stay cached until the board changes. The 10 s adds to the OG queue's worst-case retry chain, which the pending marker's TTL must outlive. A board headless was asked for is never also compared in shadow: when headless served it there is no Browser Run picture, and when it fell back, the failure is already recorded.

Each render headless was asked for writes one `render_headless_serve` row: `blob3` `outcome:` (`served` or `fell_back`), `blob4` `headless:` (its reason, or `ok`), `blob5` `browser:` (Browser Run's reason, `ok`, or `none` when it wasn't asked), and doubles `[headlessMs, browserMs, records, pageShapes, mediaAssets, imageMegapixels]`, `browserMs` -1 when Browser Run wasn't asked. No board identity.

The R2 object's `customMetadata.renderer` says what drew it (`headless` or `browser_run`), so if the rollout is undone, headless's thumbnails can be found and drawn again.

Not yet handled: headless serves a picture that lacks something it couldn't draw (an image it couldn't fetch, a video's first frame, characters no font has) rather than falling back. Its `screenshot` call doesn't return those counts yet; `compare` does.

## Real thumbnails on first share

Status: phases 2 and 3 are implemented and on; phase 1 is not shipping and phase 4 is still conditional. The mechanics of what shipped are documented above — "Default-image fallback" under the OG images section, "Keeping the thumbnail current" for the publish and edit triggers, and "Request limits" for why the render path is uncapped. This section keeps the rationale and the outstanding work.

### Problem

The first crawler to unfurl a board hits a cold OG-image cache and is sent to the generic tldraw image, and platforms cache that unfurl card on their side for days. So the first share of a board shows the logo rather than the board, and stays wrong long after the render lands seconds later.

The card itself is valid — the crawler follows the redirect and gets a real image — so there is nothing to fix in how the miss is served. The only lever is how often a crawler finds nothing, which means making the thumbnail exist first.

### Strategy

Make the thumbnail exist before the first crawler arrives. No synchronous rendering on crawler paths; the pending marker and the queue stay load-bearing as dedupe.

| Phase                       | Covers                                                | Cost                                                           | Status                |
| --------------------------- | ----------------------------------------------------- | -------------------------------------------------------------- | --------------------- |
| 2. Publish hook             | explicit publish/republish, always fresh              | negligible                                                     | done                  |
| 3. Render on every persist  | the create → draw → share flow and revived old boards | ~1 render per editing session, +1 per 5min of unbroken editing | done                  |
| 4. Hop-1 warming (optional) | immediate shares, never-edited-again boards           | negligible                                                     | published boards only |

Phase 1 was a fallback that served the default image's bytes from the worker as a `200` rather than redirecting to them. It is not shipping: it existed to protect crawlers that do not follow an `og:image` redirect, and it bought a generic card either way. Phase 4 is what covers the case it aimed at — a board shared within the debounce window of its first edit.

`getOgImage`'s stale-serve behaviour is the residual backstop: a board whose thumbnail is out of date still gets its own picture, on a short TTL, rather than the site-wide default. The general on-miss enqueue that used to sit alongside it is gone; what survives is phase 4 narrowed to the one case that needs it, a published board with no image at all, since that is the only kind with no second trigger to fall back on (see "OG images (queue-backed async rendering)").

### Beyond OG images

This isn't just a crawler fix. The result is a board thumbnail that's reliably current in R2 — kept fresh by publish and edit triggers rather than rendered synchronously per request — for every shared board, not only the ones a crawler happens to hit. That's the same primitive other surfaces need: board previews in a folder or workspace view, for instance, which today would otherwise need their own render-on-demand path or ship without a real thumbnail. Those surfaces can just read the cached image.

### Phase 0 — measure (still worth doing, no longer a gate)

Pull two numbers from existing telemetry (`mcp_shared_board_screenshot` dataset via `internal/scripts/fetch-screenshot-metrics.ts`; `room_empty`/persist log events):

- daily unique boards with contentful edit sessions
- daily unique boards receiving og-image fetches

This was originally the gate on turning edit-triggered rendering on, because it sized the sampling percentage and the raised global cap. Neither exists now: rendering is uncapped and runs for every board. The numbers are still the ones to watch, but as observation rather than a precondition — they say what thumbnail rendering actually costs per day and whether Browser Rendering's account-level session limits are anywhere near being the binding constraint.

### Full path, from first edit to first-share cache hit

```mermaid
flowchart TB
    EDIT["t=0 — a change lands<br/>in TLFileDurableObject"]
    EDIT --> PERSIST["t≤8s — persist tick advances the<br/>document clock (persistToDatabase)"]
    PERSIST --> DEBOUNCE{"scheduleOgRender<br/>(push deadline out 60s —<br/>THE rate control)"}

    DEBOUNCE -->|"more edits arrive first"| WAIT["alarm fires, sees a newer<br/>deadline, re-arms (no render)"]
    WAIT --> DEBOUNCE
    DEBOUNCE -->|"editing settled, or<br/>5min max wait hit"| GATE{"requestOgRenderForEdit<br/>(share gate; fire-and-forget,<br/>never blocks persistence)"}

    GATE -->|"file record not shared"| SKIP["skip"]
    GATE -->|"shared or unknown"| MARK{"pending marker<br/>already set?"}

    MARK -->|"yes"| DEDUPE["already_pending — no message<br/>(single-flight, not a rate limit)"]
    MARK -->|"no"| ENQ["write marker + enqueue<br/>reason: edit"]

    ENQ --> QUEUE[("queue")]

    QUEUE --> CONSUMER["consumer delivery"]
    CONSUMER -->|"board no longer viewable"| DROPV["drop + delete cached image"]
    CONSUMER -->|"cached version already current"| ACK["ack without rendering<br/>((board, version) idempotency)"]
    CONSUMER -->|"otherwise"| RENDER["re-resolve → render CURRENT content<br/>(no capacity check)"]

    RENDER --> R2[("THUMBNAILS R2<br/>og/… key, version + createdAt")]
    R2 --> SHARE["first share: crawler og:image<br/>fetch is a cache hit"]
```

There are two constants to tune, both in `config.ts`, and the measurement in "What it costs" says they only work as a pair. `OG_RENDER_DEBOUNCE_MS` (60 seconds) sets how long a board must go quiet before its thumbnail is rendered — lower it for fresher thumbnails after short bursts, raise it to absorb more of a session into one render. `OG_RENDER_MAX_WAIT_MS` (5 minutes) caps how long a continuously edited board can go stale. Raising either one alone barely moves total spend, because a longer debounce merges bursts into sessions that then run into the max wait, trading a settle render for a max-wait one; raising both together is what actually reduces renders. `OG_PENDING_MARKER_TTL_MS` is not a dial: it is a single-flight guard and a crash ceiling, cleared as soon as a render lands.

### Phase 4 (conditional) — hop-1 warming

- `getBoardOgImageUrl` in `getSocialPreview.ts` already resolves the board; add: if no fresh cached image (one R2 `head` plus version compare, extracted from `getOgImage`'s check), `ctx.waitUntil(enqueueOgImageRender(env, board, { reason: 'crawler' }))`. Thread `ctx` into the route. This is the one thing that would put `crawler` back in use as a live reason.
- Ship only if phase-3 telemetry shows first-fetch misses are still meaningful (dormant never-edited boards, mostly — the delay that immediate sharers used to beat is gone).

### Explicitly not doing

- Synchronous wait in `getOgImage` — the queue's ~5s default batch linger means a short wait mostly misses, and the phases above remove the need. Revisit only with data showing otherwise.
- An `isEmpty`-based trigger — the `file.isEmpty` column is vestigial (written `true` at creation, never flipped by client or server), so there is no outbox-visible first-content transition.
- A DO-owned render single-flight — the advisory pending marker plus the consumer's version check is the accepted model and stays adequate at these volumes.
- A cap on thumbnail rendering — see "Request limits". Capping our own derived artifact only buys staler thumbnails; the caps belong on the MCP endpoint, which is the surface an outside caller can actually drive.

### Metrics to watch

- og-route cache hit rate (should be high — every shared, edited board should already have an image). This is now an aggregate only: with no `index1` on these events there is no per-board breakdown and no "first fetch per board".
- `not_rendered_yet` rate (should fall to near-zero for edited boards; every one of these is a crawler sent to the default image rather than the board)
- renders/day by `reason`, and total Browser Run minutes — the real spend signal, since the only bound is per-board and nothing caps the total
- ratio of renders to `persist_success` events: the debounce's whole claim is that this stays well below 1, and it is the number that would show the max wait being hit more often than expected. Note this is now **two aggregate counts divided by each other**, not a per-board join — the screenshot events carry no index. A handful of pathological boards and a uniformly high ratio look the same from here
- queue depth, especially through the first days after deploy, when every actively edited board renders for the first time

### Open questions

**These gate the deploy.** The sizing rests on two numbers, and the plausible range spans the account limit, so they want answering before this ships rather than after. Both are answered by telemetry on `persist_success` — in particular by no query against the production database. Question 2 is now answered from production data (see "What it costs"); question 1 still needs this branch's `blob3` deployed, and matters less than it did, since rendering no longer depends on a board being shared.

Deliberately not a Postgres question. Postgres knows which files are `shared`, but not which are being _edited_, and the only way to approximate that there is a predicate on `file.updatedAt` — a sequential scan of a hot table to answer a capacity-planning question. `persist_success` fires on exactly the event that triggers a render, so it can carry both facts itself.

1. **What fraction of actively edited boards are link-shared (`f`)?** This is the multiplier on every render estimate here; the current constants assume `f ≈ 30%`. `sharedState` (`blob3`) records it at persist time, from the same `_fileRecordCache.shared` the render trigger gates on, so it is persist-weighted — which is the weighting render cost actually has, unlike a per-file count.

   ```sql
   -- f = shared / (shared + private). Check the other rows before trusting it: `legacy` (non-app
   -- rooms) and `deleted` never render and are correctly outside the ratio; a large `unknown` means
   -- file records often aren't loaded at persist time and the ratio stands on a thin denominator.
   SELECT blob3 AS shared_state, SUM(_sample_interval) AS persists
   FROM MEASURE
   WHERE blob1 = 'persist_success'
     AND blob2 = 'production-tldraw-multiplayer'
     AND timestamp > NOW() - INTERVAL '1' HOUR
   GROUP BY shared_state
   ```

   For the board-weighted figure instead — distinct shared boards rather than persists — group by `index1` with `blob3 = 'shared'` and count the returned rows.

   ```sql
   -- Persists per board, keyed on the durable object id (one-way, so it identifies a board without
   -- being usable as a board URL). No uniq()/count(distinct) exists in Analytics Engine, so GROUP BY
   -- and count the rows. This is also the input to question 2.
   SELECT index1 AS durable_object_id, SUM(_sample_interval) AS persists
   FROM MEASURE
   WHERE blob1 = 'persist_success'
     AND blob2 = 'production-tldraw-multiplayer'
     AND blob3 = 'shared'
     AND timestamp > NOW() - INTERVAL '1' HOUR
   GROUP BY durable_object_id
   ```

2. **How many editing sessions start per minute? — answered.** [PR 9708](https://github.com/tldraw/tldraw/pull/9708) shipped `index1` on file DO events to production, so this no longer waits on deploying this branch. Replaying the debounce over a 30 minute production window gives **~37–51 renders/min** (the spread is Analytics Engine sampling, which splits runs that were really continuous). See "What it costs" for the method, the resulting $250–350/month, and the two consequences: production would sit at 70–95% of Browser Run's 60/min account limit on day one, and `OG_RENDER_MAX_WAIT_MS` is not the cost dial — it fires for under a tenth of renders, because the median editing session spans about ten seconds.

   The query is raw rows rather than an aggregate, since sessions are a property of the sequence:

   ```sql
   -- Then group by index1 in the client, sort each board's timestamps, and count runs separated by
   -- more than OG_RENDER_DEBOUNCE_MS, adding floor(run length / OG_RENDER_MAX_WAIT_MS) per run.
   -- Divide each board's gaps by its own _sample_interval for the low end of the range.
   SELECT index1, timestamp, _sample_interval
   FROM MEASURE
   WHERE blob1 = 'persist_success'
     AND blob2 = 'production-tldraw-multiplayer'
     AND timestamp > NOW() - INTERVAL '30' MINUTE
   LIMIT 100000
   ```

   Worth re-running before the deploy rather than trusting the number here: it is one window on one afternoon, and it includes `legacy` and `deleted` rooms that never render, which this branch's `blob3` would net out.

3. Browser Run's account limits (120 concurrent browsers, 1 new browser/second) are the real ceiling now that nothing in this worker caps renders. New-browsers-per-minute is the binding one, not concurrency: even at 217 renders/min with ~8s renders that is only ~29 concurrent against a limit of 120. Worth confirming whether `quickAction` bills against those or against the separate REST quota, and watching the Browser Run dashboard's Runs tab through rollout — the failure mode is a render error and three retries (so, amplification rather than backpressure), not a clean 429.
