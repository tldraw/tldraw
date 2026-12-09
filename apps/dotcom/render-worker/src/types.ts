import { AnalyticsEngineDataset } from '@cloudflare/workers-types'
import { SentryEnvironment } from '@tldraw/worker-shared'
import { HeadlessWorkerRpc } from './headlessShadow'

// The Browser Rendering binding's Quick Actions method, copied from sync-worker's BrowserBinding.
// Cloudflare exposes `env.BROWSER.quickAction` so a Worker can call the Quick Action endpoints
// straight through the binding — no @cloudflare/puppeteer, no API token. Requires
// compatibility_date >= 2026-03-24. Not in @cloudflare/workers-types yet, so the small surface used
// here is declared locally; it resolves to a standard `Response` (PNG bytes, with an
// `X-Browser-Ms-Used` header).
export interface BrowserBinding {
	quickAction(action: 'screenshot', options: unknown): Promise<Response>
}

export interface Environment extends SentryEnvironment {
	// Cloudflare Browser Rendering binding — the worker's production render path. Undefined in tests,
	// where the render call fails closed.
	BROWSER: BrowserBinding | undefined

	// The browser_run_session spend ledger and the screenshot shadow's render_shadow_compare, in the
	// same MEASURE dataset sync-worker uses. Neither carries board identity. Undefined in tests.
	MEASURE: AnalyticsEngineDataset | undefined

	// The headless editor's worker. Deployed separately and bound on staging and production for the
	// screenshot shadow (headlessShadow.ts); unbound, the shadow never runs. In local dev it is bound to
	// a local session of that worker, which draws every render (see RENDER_WITH_HEADLESS).
	HEADLESS_WORKER: HeadlessWorkerRpc | undefined

	// Origin serving the render page (THUMBNAIL_RENDER_PATH): the app host, where a route hands the
	// page to this worker. Set per deployed environment in wrangler.toml; local dev opens no page.
	RENDER_PAGE_ORIGIN: string | undefined

	// Development only: draw with HEADLESS_WORKER instead of the BROWSER binding, which cannot reach a
	// page on localhost. Set in [env.dev.vars]; unset everywhere else, which keeps deployed
	// environments on Browser Run.
	RENDER_WITH_HEADLESS: string | undefined
}
