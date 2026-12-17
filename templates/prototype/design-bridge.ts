import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { IncomingMessage, ServerResponse } from 'node:http'
import { dirname, join } from 'node:path'
import { Plugin } from 'vite'

/**
 * Dev-server endpoints that connect the canvas to files in this repo:
 *
 * - The canvas pushes its open comment threads to `.design/comments.json`, so an agent working in
 *   the repo can read them, change the screen's source, and resolve the thread.
 * - "Save to repo" writes the board to `boards/main.tldr`, so committing publishes it.
 *
 * Only runs under `vite dev`. Production builds have no bridge; the canvas skips these calls.
 */
export function designBridge(): Plugin {
	const resolutions: { threadId: string; note: string }[] = []

	return {
		name: 'design-bridge',
		apply: 'serve',
		configureServer(server) {
			const root = server.config.root
			const commentsFile = join(root, '.design', 'comments.json')
			const boardFile = join(root, 'boards', 'main.tldr')

			const readBody = (req: IncomingMessage) =>
				new Promise<string>((resolveBody, reject) => {
					let body = ''
					req.on('data', (chunk) => (body += chunk))
					req.on('end', () => resolveBody(body))
					req.on('error', reject)
				})

			const send = (res: ServerResponse, status: number, body: unknown) => {
				res.statusCode = status
				res.setHeader('Content-Type', 'application/json')
				res.end(JSON.stringify(body))
			}

			const write = async (file: string, contents: string) => {
				await mkdir(dirname(file), { recursive: true })
				await writeFile(file, contents)
			}

			server.middlewares.use('/__design', async (req, res, next) => {
				try {
					const url = new URL(req.url ?? '/', 'http://localhost')
					const path = url.pathname

					if (path === '/comments' && req.method === 'POST') {
						await write(commentsFile, JSON.stringify(JSON.parse(await readBody(req)), null, 2))
						return send(res, 200, { ok: true })
					}
					if (path === '/comments' && req.method === 'GET') {
						const contents = await readFile(commentsFile, 'utf8').catch(() => '{"threads":[]}')
						return send(res, 200, JSON.parse(contents))
					}
					const resolve = path.match(/^\/comments\/([^/]+)\/resolve$/)
					if (resolve && req.method === 'POST') {
						const body = await readBody(req)
						const note = body ? String(JSON.parse(body).note ?? '') : ''
						resolutions.push({ threadId: decodeURIComponent(resolve[1]), note })
						return send(res, 200, { queued: true })
					}
					if (path === '/resolutions' && req.method === 'GET') {
						return send(res, 200, { resolutions: resolutions.splice(0) })
					}
					if (path === '/board' && req.method === 'POST') {
						await write(boardFile, await readBody(req))
						return send(res, 200, { ok: true, file: 'boards/main.tldr' })
					}
					if (path === '/board' && req.method === 'GET') {
						const contents = await readFile(boardFile, 'utf8').catch(() => null)
						return contents ? send(res, 200, JSON.parse(contents)) : send(res, 404, null)
					}
					next()
				} catch (error) {
					send(res, 500, { error: String(error) })
				}
			})
		},
	}
}
