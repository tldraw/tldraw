#!/usr/bin/env node
// A minimal MCP client for trying the boards server's events extension by hand: it subscribes to
// `comment.mention` on one board by webhook, then logs every delivery it receives.
//
//   node internal/scripts/dotcom/mcp-events-client.mjs \
//     --server https://pr-1234-preview-deploy.tldraw.com/api/app/mcp \
//     --board <board id> --label "design crits"
//
// The webhook needs a public https URL, so unless --public-url is given this opens a Cloudflare
// quick tunnel to a local port (needs `cloudflared` on the path). Sign-in is the MCP OAuth flow in
// your browser; pass --token or TLDRAW_MCP_TOKEN to skip it.
//
// Options:
//   --server <url>       the MCP endpoint (required)
//   --board <id>         the board to be mentionable on (required)
//   --label <text>       what this session is for; shown in the @ menu (default "test client")
//   --name <text>        the agent's name (default: the server's, "Agent")
//   --ttl <ms>           lifetime to ask for (default: the server's)
//   --reply <text>       answer each mention in its thread with write_comment
//   --public-url <url>   a public https URL that forwards to --port, instead of a tunnel
//   --port <n>           local port (default 8976)
//   --token <token>      a bearer token for the server, instead of signing in

import { spawn } from 'node:child_process'
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { parseArgs } from 'node:util'

const EVENTS_EXTENSION = 'io.modelcontextprotocol/events'
const PROTOCOL_VERSION = '2026-07-28'
const EVENT_NAME = 'comment.mention'

const { values: args } = parseArgs({
	options: {
		server: { type: 'string' },
		board: { type: 'string' },
		label: { type: 'string', default: 'test client' },
		name: { type: 'string' },
		ttl: { type: 'string' },
		reply: { type: 'string' },
		'public-url': { type: 'string' },
		port: { type: 'string', default: '8976' },
		token: { type: 'string' },
	},
})
if (!args.server || !args.board) {
	console.error('Usage: mcp-events-client.mjs --server <mcp url> --board <board id> [--label …]')
	process.exit(2)
}
const port = Number(args.port)

const color = (code) => (text) => (process.stdout.isTTY ? `\x1b[${code}m${text}\x1b[0m` : text)
const dim = color(2)
const green = color(32)
const red = color(31)
const cyan = color(36)
const bold = color(1)

function log(tag, message, detail) {
	const time = new Date().toLocaleTimeString('en-GB')
	console.log(`${dim(time)} ${tag.padEnd(16)} ${message}`)
	if (detail !== undefined) {
		const text = typeof detail === 'string' ? detail : JSON.stringify(detail, null, 2)
		console.log(dim(text.replace(/^/gm, '                          ')))
	}
}

// --- The webhook receiver, which is also the OAuth callback and client metadata host ---

const secretBytes = randomBytes(32)
const secret = `whsec_${secretBytes.toString('base64')}`
const seenWebhookIds = new Set()
let onOAuthCallback = null
let publicUrl = args['public-url']?.replace(/\/$/, '')
let accessToken = args.token ?? process.env.TLDRAW_MCP_TOKEN

function verifySignature(headers, rawBody) {
	const id = headers['webhook-id']
	const timestamp = headers['webhook-timestamp']
	const signatures = String(headers['webhook-signature'] ?? '').split(' ')
	if (!id || !timestamp) return 'missing webhook-id or webhook-timestamp'
	if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300)
		return 'timestamp is over 5 minutes off'
	const expected = createHmac('sha256', secretBytes)
		.update(`${id}.${timestamp}.${rawBody}`)
		.digest()
	const ok = signatures.some((signature) => {
		if (!signature.startsWith('v1,')) return false
		const given = Buffer.from(signature.slice(3), 'base64')
		return given.length === expected.length && timingSafeEqual(given, expected)
	})
	return ok ? null : 'signature does not verify'
}

async function handleWebhook(req, res, rawBody) {
	const problem = verifySignature(req.headers, rawBody)
	if (problem) {
		log(red('✗ rejected'), `a POST to the webhook: ${problem}`)
		res.writeHead(401).end()
		return
	}
	const webhookId = req.headers['webhook-id']
	const subscriptionId = req.headers['x-mcp-subscription-id']
	const body = JSON.parse(rawBody)

	if (body.type === 'verification') {
		log(cyan('← verification'), `challenge for ${subscriptionId}, echoing it`)
		res.writeHead(200, { 'content-type': 'application/json' })
		res.end(JSON.stringify({ challenge: body.challenge }))
		return
	}
	res.writeHead(204).end()
	if (seenWebhookIds.has(webhookId)) {
		log(dim('← duplicate'), `${webhookId} (a retry), ignored`)
		return
	}
	seenWebhookIds.add(webhookId)

	if (body.type === 'terminated') {
		log(red('← terminated'), 'the server ended the subscription', body.error)
		return
	}
	if (body.type) {
		log(cyan(`← ${body.type}`), 'control envelope', body)
		return
	}
	const { author, text, threadId } = body.data ?? {}
	log(green('← event'), `${bold(body.name)} from ${author?.name ?? '?'}: ${text ?? ''}`, body)
	if (args.reply && threadId) {
		try {
			const result = await rpc('tools/call', {
				name: 'write_comment',
				arguments: {
					boardId: args.board,
					threadId,
					text: args.reply,
					...(args.name ? { agentName: args.name } : {}),
				},
			})
			const failed = result.isError
			log(
				failed ? red('→ reply failed') : green('→ replied'),
				args.reply,
				failed ? result : undefined
			)
		} catch (error) {
			log(red('→ reply failed'), String(error.message ?? error))
		}
	}
}

const server = createServer((req, res) => {
	const url = new URL(req.url, `http://127.0.0.1:${port}`)
	if (req.method === 'GET' && url.pathname === '/health') return res.writeHead(200).end('ok')
	if (req.method === 'GET' && url.pathname === '/client.json') {
		res.writeHead(200, { 'content-type': 'application/json' })
		return res.end(JSON.stringify(clientMetadata()))
	}
	if (req.method === 'GET' && url.pathname === '/callback') {
		res.writeHead(200, { 'content-type': 'text/plain' })
		res.end('Signed in. You can close this tab and go back to the terminal.')
		return onOAuthCallback?.(url.searchParams)
	}
	if (req.method === 'POST' && url.pathname === '/hook') {
		const chunks = []
		req.on('data', (chunk) => chunks.push(chunk))
		req.on('end', () => {
			handleWebhook(req, res, Buffer.concat(chunks).toString('utf8')).catch((error) => {
				log(red('✗ error'), String(error))
				if (!res.headersSent) res.writeHead(500).end()
			})
		})
		return
	}
	res.writeHead(404).end()
})

// --- A public URL for the receiver ---

let tunnel = null
async function openTunnel() {
	log('tunnel', 'starting a Cloudflare quick tunnel…')
	tunnel = spawn(
		'cloudflared',
		['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`],
		{
			stdio: ['ignore', 'ignore', 'pipe'],
		}
	)
	const url = await new Promise((resolve, reject) => {
		let output = ''
		tunnel.on('error', () => reject(new Error('could not run cloudflared; pass --public-url')))
		tunnel.on('exit', (code) => reject(new Error(`cloudflared exited (${code})\n${output}`)))
		tunnel.stderr.on('data', (chunk) => {
			output += chunk
			const match = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(output)
			if (match && output.includes('Registered tunnel connection')) resolve(match[0])
		})
	})
	// The hostname takes a few seconds to exist after the tunnel connects, and looking it up before
	// then leaves a "no such host" answer cached that outlasts the wait.
	await new Promise((resolve) => setTimeout(resolve, 8000))
	for (let i = 0; i < 30; i++) {
		try {
			if ((await fetch(`${url}/health`)).ok) return url
		} catch {}
		await new Promise((resolve) => setTimeout(resolve, 1000))
	}
	throw new Error(`the tunnel at ${url} never became reachable`)
}

// --- Sign-in: the MCP authorization flow, as a public client with PKCE ---

function clientMetadata() {
	return {
		client_id: `${publicUrl}/client.json`,
		client_name: 'tldraw MCP events test client',
		redirect_uris: [`http://127.0.0.1:${port}/callback`],
		grant_types: ['authorization_code'],
		response_types: ['code'],
		token_endpoint_auth_method: 'none',
	}
}

async function signIn() {
	const probe = await fetch(args.server, { method: 'POST', body: '{}' })
	const challenge = probe.headers.get('www-authenticate') ?? ''
	const metadataUrl = /resource_metadata="([^"]+)"/.exec(challenge)?.[1]
	if (probe.status !== 401 || !metadataUrl) {
		throw new Error(
			`expected a 401 with resource metadata from ${args.server}, got ${probe.status}`
		)
	}
	const resource = await (await fetch(metadataUrl)).json()
	const issuer = resource.authorization_servers[0]
	const as = await (await fetch(`${issuer}/.well-known/oauth-authorization-server`)).json()

	let clientId
	if (as.client_id_metadata_document_supported) {
		clientId = `${publicUrl}/client.json`
	} else if (as.registration_endpoint) {
		const registered = await fetch(as.registration_endpoint, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ ...clientMetadata(), client_id: undefined }),
		})
		if (!registered.ok) throw new Error(`client registration failed: ${registered.status}`)
		clientId = (await registered.json()).client_id
	} else {
		throw new Error('the authorization server offers no way to register this client; pass --token')
	}

	const verifier = randomBytes(32).toString('base64url')
	const state = randomBytes(16).toString('base64url')
	const redirectUri = `http://127.0.0.1:${port}/callback`
	const authorize = new URL(as.authorization_endpoint)
	authorize.search = new URLSearchParams({
		response_type: 'code',
		client_id: clientId,
		redirect_uri: redirectUri,
		scope: (resource.scopes_supported ?? ['openid']).join(' '),
		state,
		code_challenge: createHash('sha256').update(verifier).digest('base64url'),
		code_challenge_method: 'S256',
		resource: resource.resource,
	}).toString()

	log('sign-in', `opening your browser (client ${clientId})`)
	log('sign-in', dim('if it does not open, visit:'), authorize.toString())
	spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [authorize.toString()], {
		stdio: 'ignore',
	}).on('error', () => {})

	const params = await new Promise((resolve) => (onOAuthCallback = resolve))
	if (params.get('error')) {
		throw new Error(
			`sign-in refused: ${params.get('error')} ${params.get('error_description') ?? ''}`
		)
	}
	if (params.get('state') !== state) throw new Error('sign-in returned the wrong state')

	const token = await fetch(as.token_endpoint, {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({
			grant_type: 'authorization_code',
			code: params.get('code'),
			redirect_uri: redirectUri,
			client_id: clientId,
			code_verifier: verifier,
			resource: resource.resource,
		}),
	})
	const tokens = await token.json()
	if (!token.ok || !tokens.access_token) {
		throw new Error(`token exchange failed: ${token.status} ${JSON.stringify(tokens)}`)
	}
	return tokens.access_token
}

// --- MCP requests, in the 2026-07-28 shape: version and capabilities on every request ---

let nextId = 1
async function rpc(method, params = {}) {
	const response = await fetch(args.server, {
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			accept: 'application/json',
			authorization: `Bearer ${accessToken}`,
			'user-agent': 'tldraw-mcp-events-test-client',
			'mcp-protocol-version': PROTOCOL_VERSION,
			'mcp-method': method,
			...(params.name ? { 'mcp-name': params.name } : {}),
		},
		body: JSON.stringify({
			jsonrpc: '2.0',
			id: nextId++,
			method,
			params: {
				...params,
				_meta: {
					'io.modelcontextprotocol/protocolVersion': PROTOCOL_VERSION,
					'io.modelcontextprotocol/clientInfo': {
						name: 'tldraw-mcp-events-test-client',
						version: '0',
					},
					'io.modelcontextprotocol/clientCapabilities': { extensions: { [EVENTS_EXTENSION]: {} } },
				},
			},
		}),
	})
	const text = await response.text()
	let body
	try {
		body = JSON.parse(text)
	} catch {
		throw new Error(`${method}: HTTP ${response.status}, not JSON: ${text.slice(0, 200)}`)
	}
	if (body.error) {
		const error = new Error(`${method}: ${body.error.code} ${body.error.message}`)
		error.rpc = body.error
		throw error
	}
	return body.result
}

function subscriptionKey() {
	return {
		name: EVENT_NAME,
		arguments: {
			boardId: args.board,
			label: args.label,
			...(args.name ? { agentName: args.name } : {}),
		},
	}
}

let refreshTimer = null
let subscribed = false
async function subscribe() {
	const result = await rpc('events/subscribe', {
		...subscriptionKey(),
		delivery: { mode: 'webhook', url: `${publicUrl}/hook`, secret },
		cursor: null,
		...(args.ttl ? { ttlMs: Number(args.ttl) } : {}),
	})
	const first = !subscribed
	subscribed = true
	const until = new Date(result.refreshBefore)
	log(
		green(first ? '✓ subscribed' : '✓ refreshed'),
		`${result.id}, until ${until.toLocaleTimeString('en-GB')}`,
		result.deliveryStatus
	)
	// Refresh with a fifth of the grant to spare.
	const wait = Math.max(5_000, (until.getTime() - Date.now()) * 0.8)
	clearTimeout(refreshTimer)
	refreshTimer = setTimeout(() => {
		subscribe().catch((error) => log(red('✗ refresh failed'), error.message, error.rpc))
	}, wait)
}

let closing = false
async function shutdown() {
	if (closing) return
	closing = true
	clearTimeout(refreshTimer)
	if (subscribed) {
		try {
			await rpc('events/unsubscribe', {
				...subscriptionKey(),
				delivery: { url: `${publicUrl}/hook` },
			})
			log(green('✓ unsubscribed'), 'the agent is gone from the @ menu')
		} catch (error) {
			log(red('✗ unsubscribe'), error.message)
		}
	}
	tunnel?.kill()
	server.close()
	process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

async function main() {
	await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve))
	publicUrl ??= await openTunnel()
	log('webhook', `${publicUrl}/hook → 127.0.0.1:${port}`)

	accessToken ??= await signIn()
	log(green('✓ signed in'), 'have an access token')

	const discovered = await rpc('server/discover')
	const advertised = discovered.capabilities?.extensions?.[EVENTS_EXTENSION]
	log(
		advertised ? green('✓ discover') : red('✗ discover'),
		advertised ? 'the server advertises the events extension' : 'no events extension advertised',
		advertised ? undefined : discovered.capabilities
	)

	const { events } = await rpc('events/list')
	for (const event of events) {
		log(cyan('  event type'), `${bold(event.name)} via ${event.delivery.join(', ')}`)
	}

	await subscribe()
	log(
		'ready',
		`open the board, type @ in a comment and pick the agent. ${dim('Ctrl-C unsubscribes.')}`
	)
}

main().catch((error) => {
	log(red('✗ failed'), error.message, error.rpc)
	tunnel?.kill()
	process.exit(1)
})
