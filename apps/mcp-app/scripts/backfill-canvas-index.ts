/**
 * Indexes the canvases of sessions that saved before the canvas index existed.
 *
 * Lists the TldrawMCP objects that hold data through the Cloudflare API, then has the
 * deployed worker index each one (POST /admin/canvas-index/backfill). Safe to re-run.
 *
 *   CLOUDFLARE_API_TOKEN=… CLOUDFLARE_ACCOUNT_ID=… MCP_ADMIN_TOKEN=… \
 *     pnpm --filter mcp-app backfill-canvas-index [worker origin]
 *
 * The API token needs Workers Scripts read. MCP_ADMIN_TOKEN must match the worker's
 * secret (`wrangler secret put MCP_ADMIN_TOKEN`).
 */

const SCRIPT_NAME = 'tldraw-mcp-app'
const CLASS_NAME = 'TldrawMCP'
// The worker's own cap on one backfill request.
const BATCH_SIZE = 100

function requireEnv(name: string): string {
	const value = process.env[name]
	if (!value) throw new Error(`Set ${name}`)
	return value
}

const apiToken = requireEnv('CLOUDFLARE_API_TOKEN')
const accountId = requireEnv('CLOUDFLARE_ACCOUNT_ID')
const adminToken = requireEnv('MCP_ADMIN_TOKEN')
const workerOrigin = process.argv[2] ?? 'https://tldraw-mcp-app.tldraw.workers.dev'

interface CloudflareResponse<T> {
	success: boolean
	errors: Array<{ message: string }>
	result: T
	result_info?: { cursor?: string; cursors?: { after?: string } }
}

async function cloudflare<T>(path: string): Promise<CloudflareResponse<T>> {
	const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}${path}`, {
		headers: { Authorization: `Bearer ${apiToken}` },
	})
	const body = (await res.json()) as CloudflareResponse<T>
	if (!body.success) {
		throw new Error(`${path}: ${body.errors.map((e) => e.message).join('; ')}`)
	}
	return body
}

async function findNamespaceId(): Promise<string> {
	const { result } = await cloudflare<Array<{ id: string; script?: string; class?: string }>>(
		'/workers/durable_objects/namespaces?per_page=1000'
	)
	const namespace = result.find((ns) => ns.script === SCRIPT_NAME && ns.class === CLASS_NAME)
	if (!namespace) throw new Error(`No ${CLASS_NAME} namespace for ${SCRIPT_NAME}`)
	return namespace.id
}

async function* objectIdsWithData(namespaceId: string): AsyncGenerator<string> {
	let cursor: string | undefined
	do {
		const query = new URLSearchParams({ limit: '10000', ...(cursor ? { cursor } : {}) })
		const page = await cloudflare<Array<{ id: string; hasStoredData: boolean }>>(
			`/workers/durable_objects/namespaces/${namespaceId}/objects?${query}`
		)
		for (const object of page.result) if (object.hasStoredData) yield object.id
		cursor = page.result_info?.cursors?.after || page.result_info?.cursor || undefined
	} while (cursor)
}

interface BackfillResult {
	objectId: string
	canvases?: number
	error?: string
}

async function backfill(objectIds: string[]): Promise<BackfillResult[]> {
	const res = await fetch(`${workerOrigin}/admin/canvas-index/backfill`, {
		method: 'POST',
		headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
		body: JSON.stringify({ objectIds }),
	})
	if (!res.ok) throw new Error(`backfill: ${res.status} ${await res.text()}`)
	return ((await res.json()) as { results: BackfillResult[] }).results
}

async function main() {
	const namespaceId = await findNamespaceId()
	let objects = 0
	let canvases = 0
	const failures: BackfillResult[] = []
	let batch: string[] = []

	const flush = async () => {
		if (batch.length === 0) return
		for (const result of await backfill(batch)) {
			if (result.error) failures.push(result)
			else canvases += result.canvases ?? 0
		}
		objects += batch.length
		batch = []
		console.error(`${objects} sessions, ${canvases} canvases indexed, ${failures.length} failed`)
	}

	for await (const objectId of objectIdsWithData(namespaceId)) {
		batch.push(objectId)
		if (batch.length === BATCH_SIZE) await flush()
	}
	await flush()

	for (const failure of failures) console.error(`${failure.objectId}: ${failure.error}`)
	if (failures.length > 0) process.exitCode = 1
}

main().catch((err) => {
	console.error(err)
	process.exitCode = 1
})
