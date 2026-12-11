import { describe, expect, it } from 'vitest'
import { blockUnknownOrigins, isAllowedOrigin } from './origins'

const env = { IS_LOCAL: undefined }

function request(headers: Record<string, string>, url = 'https://www.tldraw.com/api/app/admin/x') {
	return new Request(url, { headers })
}

// Computed the way VS Code's `parentOriginHash` does, for a desktop parent origin and a random salt.
const VSCODE_WEBVIEW_HOST = '18nq3ded2p9pck9cdokmqdmd88m58228qvd7tf0o46ur2f9es9hb'
const VSCODE_WEBVIEW_ORIGIN = `vscode-webview://${VSCODE_WEBVIEW_HOST}`

describe('isAllowedOrigin', () => {
	it.each([
		'https://tldraw.com',
		'https://www.tldraw.com',
		'https://tldraw.dev',
		'https://tldrawusercontent.com',
		'http://localhost:3000',
		// The sandbox ChatGPT and Codex render MCP app views in; Codex desktop has its own scheme.
		'https://abc123.web-sandbox.oaiusercontent.com',
		'codex-sandbox://mcp-server-tldraw-abc123.web-sandbox.oaiusercontent.com',
		'https://abc123.claudemcpcontent.com',
		VSCODE_WEBVIEW_ORIGIN,
	])('allows %s', (origin) => {
		expect(isAllowedOrigin(origin)).toBe(origin)
	})

	it.each([
		'https://evil.com',
		'https://tldraw.com.evil.com',
		'https://oaiusercontent.com',
		'https://web-sandbox.oaiusercontent.com.evil.com',
		'https://claudemcpcontent.com',
		'https://abc123.claudemcpcontent.com.evil.com',
		'http://abc123.claudemcpcontent.com',
		'vscode-webview://',
		`vscode-webview://${VSCODE_WEBVIEW_HOST.slice(1)}`,
		`vscode-webview://${VSCODE_WEBVIEW_HOST}0`,
		`vscode-webview://${VSCODE_WEBVIEW_HOST.toUpperCase()}`,
		`vscode-webview://${VSCODE_WEBVIEW_HOST.slice(1)}w`,
		`${VSCODE_WEBVIEW_ORIGIN}/index.html`,
		`${VSCODE_WEBVIEW_ORIGIN}.evil.com`,
		`https://${VSCODE_WEBVIEW_HOST}`,
		`vscode-file://${VSCODE_WEBVIEW_HOST}`,
		'',
	])('rejects %s', (origin) => {
		expect(isAllowedOrigin(origin)).toBeUndefined()
	})
})

describe('blockUnknownOrigins', () => {
	it('allows a same-origin navigation', async () => {
		expect(
			await blockUnknownOrigins(
				request({ 'sec-fetch-mode': 'navigate', 'sec-fetch-site': 'same-origin' }),
				env
			)
		).toBeUndefined()
	})

	it('allows a request from an allowed origin', async () => {
		expect(
			await blockUnknownOrigins(
				request({ origin: 'https://tldraw.com', 'sec-fetch-site': 'cross-site' }),
				env
			)
		).toBeUndefined()
	})

	it('blocks a request from an unknown origin', async () => {
		const response = await blockUnknownOrigins(request({ origin: 'https://evil.com' }), env)
		expect(response?.status).toBe(403)
	})

	it('allows a Zero query with a forwarded Claude MCP sandbox origin', async () => {
		expect(
			await blockUnknownOrigins(
				request(
					{ origin: 'https://abc123.claudemcpcontent.com' },
					'https://www.tldraw.com/api/app/zero/query'
				),
				env
			)
		).toBeUndefined()
	})

	it('allows a file sync socket from a VS Code MCP app view', async () => {
		expect(
			await blockUnknownOrigins(
				request(
					{ origin: VSCODE_WEBVIEW_ORIGIN, upgrade: 'websocket' },
					'https://www.tldraw.com/api/app/file/abc'
				),
				env
			)
		).toBeUndefined()
	})

	// Browsers omit Origin on a top-level GET navigation, so a link followed from another site
	// arrives with no Origin but with the user's cookies. Sec-Fetch-Site is what distinguishes it
	// from a request the user started themselves.
	it('blocks a cross-site navigation that carries no origin', async () => {
		const response = await blockUnknownOrigins(
			request({ 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' }),
			env
		)
		expect(response?.status).toBe(403)
	})

	// Browsers omit Origin on no-cors subresource loads too, which is how these workers serve
	// public assets: an <img> with no crossorigin attribute is indistinguishable from a link click
	// by Sec-Fetch-Site alone.
	it.each(['no-cors', 'cors'])(
		'allows a cross-site %s subresource that carries no origin',
		async (secFetchMode) => {
			expect(
				await blockUnknownOrigins(
					request(
						{ 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': secFetchMode },
						'https://tldrawusercontent.com/some-asset'
					),
					env
				)
			).toBeUndefined()
		}
	)

	it.each(['none', 'same-site'])(
		'allows a %s navigation that carries no origin',
		async (secFetchSite) => {
			expect(
				await blockUnknownOrigins(
					request({ 'sec-fetch-mode': 'navigate', 'sec-fetch-site': secFetchSite }),
					env
				)
			).toBeUndefined()
		}
	)

	// Non-browser callers send neither header, and have no ambient session to borrow.
	it('allows a request with neither origin nor sec-fetch-site', async () => {
		expect(await blockUnknownOrigins(request({}), env)).toBeUndefined()
	})

	it('allows the auth callback regardless of origin', async () => {
		expect(
			await blockUnknownOrigins(
				request({ origin: 'https://evil.com' }, 'https://www.tldraw.com/auth/callback'),
				env
			)
		).toBeUndefined()
	})

	it.each([
		{ origin: 'https://evil.com' },
		{ 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' },
	] as Record<string, string>[])(
		'allows a normally blocked request locally: %j',
		async (headers) => {
			expect((await blockUnknownOrigins(request(headers), env))?.status).toBe(403)
			expect(await blockUnknownOrigins(request(headers), { IS_LOCAL: 'true' })).toBeUndefined()
		}
	)
})
