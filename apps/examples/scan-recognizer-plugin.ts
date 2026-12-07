import type { IncomingMessage, ServerResponse } from 'http'
import { loadEnv, type Plugin } from 'vite'
import {
	RECOGNITION_PROMPT,
	RECOGNITION_TOOL,
} from './src/examples/use-cases/scan-to-shapes/recognitionPrompt'

const ROUTE = '/api/scan/recognize'
const MAX_BODY_BYTES = 24 * 1024 * 1024
const DEFAULT_MAX_TOKENS = 16000
// Below this an answer is likely to be cut off before it lists everything in the photo.
const MIN_USEFUL_TOKENS = 1000
const MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/webp']

interface Photo {
	image: string
	mediaType: string
}

/** What a provider answered: what the model passed to the tool, or why there is nothing. */
type Recognition = { answer: ToolInput } | { failure: string }

interface ToolInput {
	surface?: unknown
	elements?: unknown
}

// Neither provider forces the tool call. The current models think before they answer, and
// reject a forced tool choice; the prompt asks for the call instead.
interface Provider {
	defaultModel: string
	recognize(apiKey: string, model: string, maxTokens: number, photo: Photo): Promise<Recognition>
}

/**
 * Local-only recognizer for the scan to shapes example. It exists so the model key stays on the
 * dev machine instead of in the browser. The key is read from the shell or from
 * `apps/examples/.env.local`: `OPENROUTER_API_KEY` if there is one, otherwise `ANTHROPIC_API_KEY`.
 * `SCAN_RECOGNIZER_MODEL` overrides the model and `SCAN_RECOGNIZER_MAX_TOKENS` the length of its
 * answer. The route is not part of the built site.
 */
export function scanRecognizerPlugin({ envDir }: { envDir: string }): Plugin {
	return {
		name: 'scan-recognizer',
		apply: 'serve',
		configureServer(server) {
			server.middlewares.use(ROUTE, (req, res) => {
				// Read the env on every request so adding a key does not need a restart.
				const env = loadEnv(server.config.mode, envDir, '')
				recognize(req, res, env).catch((error: unknown) => {
					sendJson(res, 500, { error: 'failed', message: errorMessage(error) })
				})
			})
		},
	}
}

async function recognize(req: IncomingMessage, res: ServerResponse, env: Record<string, string>) {
	if (req.method !== 'POST') {
		return sendJson(res, 405, { error: 'method-not-allowed', message: 'Use POST.' })
	}

	// The same precedence as the starter kits: an OpenRouter key wins over a provider key.
	const provider = env.OPENROUTER_API_KEY ? openRouter : env.ANTHROPIC_API_KEY ? anthropic : null
	const apiKey = env.OPENROUTER_API_KEY || env.ANTHROPIC_API_KEY
	if (!provider || !apiKey) {
		return sendJson(res, 501, {
			error: 'not-configured',
			message:
				'Add OPENROUTER_API_KEY or ANTHROPIC_API_KEY to apps/examples/.env.local to turn on recognition.',
		})
	}

	const body = JSON.parse(await readBody(req)) as { image?: unknown; mediaType?: unknown }
	if (typeof body.image !== 'string' || !MEDIA_TYPES.includes(body.mediaType as string)) {
		return sendJson(res, 400, {
			error: 'bad-request',
			message: 'Expected { image: base64, mediaType }.',
		})
	}

	const model = env.SCAN_RECOGNIZER_MODEL || provider.defaultModel
	// A key with a spending limit is refused outright if the limit cannot cover the whole
	// allowance, however short the answer would have been.
	const maxTokens = Number(env.SCAN_RECOGNIZER_MAX_TOKENS) || DEFAULT_MAX_TOKENS
	const recognition = await provider.recognize(apiKey, model, maxTokens, {
		image: body.image,
		mediaType: body.mediaType as string,
	})
	if ('failure' in recognition) {
		return sendJson(res, 502, { error: 'model-error', message: `${model}: ${recognition.failure}` })
	}
	const { surface = null, elements = [] } = recognition.answer
	sendJson(res, 200, { model, surface, elements })
}

const anthropic: Provider = {
	defaultModel: 'claude-fable-5-2',
	async recognize(apiKey, model, maxTokens, photo) {
		const response = await fetch('https://api.anthropic.com/v1/messages', {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				'x-api-key': apiKey,
				'anthropic-version': '2023-06-01',
			},
			body: JSON.stringify({
				model,
				max_tokens: maxTokens,
				messages: [
					{
						role: 'user',
						content: [
							{
								type: 'image',
								source: { type: 'base64', media_type: photo.mediaType, data: photo.image },
							},
							{ type: 'text', text: RECOGNITION_PROMPT },
						],
					},
				],
				tools: [RECOGNITION_TOOL],
				tool_choice: { type: 'auto' },
			}),
		})
		const result = (await response.json()) as {
			content?: { type: string; name?: string; input?: ToolInput }[]
			stop_reason?: string
			error?: { message?: string }
		}
		if (!response.ok) return { failure: result.error?.message ?? response.statusText }

		const toolUse = result.content?.find(
			(block) => block.type === 'tool_use' && block.name === RECOGNITION_TOOL.name
		)
		if (!toolUse) return { failure: `no elements reported (stop reason: ${result.stop_reason})` }
		return { answer: toolUse.input ?? {} }
	},
}

const openRouter: Provider = {
	defaultModel: 'anthropic/claude-fable-5.2',
	async recognize(apiKey, model, maxTokens, photo) {
		let { response, result } = await askOpenRouter(apiKey, model, maxTokens, photo)

		// A key with a spending limit is refused when the limit cannot cover the whole
		// allowance, even though a typical answer uses a fraction of it. The refusal says what
		// the key can cover, so ask again for that.
		const affordable = Number(/can only afford (\d+)/.exec(result.error?.message ?? '')?.[1])
		if (affordable >= MIN_USEFUL_TOKENS && affordable < maxTokens) {
			const reduced = Math.floor(affordable * 0.95)
			;({ response, result } = await askOpenRouter(apiKey, model, reduced, photo))
		}

		if (!response.ok || result.error) {
			// OpenRouter's own message for an upstream failure is only "Provider returned
			// error"; what the provider actually said is in the metadata.
			const raw = result.error?.metadata?.raw
			const detail = typeof raw === 'string' ? raw : raw ? JSON.stringify(raw) : ''
			const message = result.error?.message ?? response.statusText
			return { failure: detail ? `${message}: ${detail}` : message }
		}

		const choice = result.choices?.[0]
		const call = choice?.message?.tool_calls?.find(
			(toolCall) => toolCall.function?.name === RECOGNITION_TOOL.name
		)
		if (!call?.function?.arguments) {
			return { failure: `no elements reported (finish reason: ${choice?.finish_reason})` }
		}
		try {
			return { answer: JSON.parse(call.function.arguments) as ToolInput }
		} catch {
			// A reply cut off at the token limit ends mid-JSON.
			return { failure: `the reply was not valid JSON (finish reason: ${choice?.finish_reason})` }
		}
	},
}

interface OpenRouterResult {
	choices?: {
		finish_reason?: string
		message?: { tool_calls?: { function?: { name?: string; arguments?: string } }[] }
	}[]
	error?: { message?: string; metadata?: { raw?: unknown } }
}

async function askOpenRouter(apiKey: string, model: string, maxTokens: number, photo: Photo) {
	const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
		method: 'POST',
		headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
		body: JSON.stringify({
			model,
			max_tokens: maxTokens,
			messages: [
				{
					role: 'user',
					content: [
						{
							type: 'image_url',
							image_url: { url: `data:${photo.mediaType};base64,${photo.image}` },
						},
						{ type: 'text', text: RECOGNITION_PROMPT },
					],
				},
			],
			tools: [
				{
					type: 'function',
					function: {
						name: RECOGNITION_TOOL.name,
						description: RECOGNITION_TOOL.description,
						parameters: RECOGNITION_TOOL.input_schema,
					},
				},
			],
			tool_choice: 'auto',
		}),
	})
	// OpenRouter reports some upstream failures in the body of a 200, so the body is always read.
	return { response, result: (await response.json()) as OpenRouterResult }
}

function readBody(req: IncomingMessage) {
	return new Promise<string>((resolve, reject) => {
		const chunks: Buffer[] = []
		let size = 0
		req.on('data', (chunk: Buffer) => {
			size += chunk.length
			if (size > MAX_BODY_BYTES) {
				reject(new Error('The image is too large.'))
				req.destroy()
				return
			}
			chunks.push(chunk)
		})
		req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
		req.on('error', reject)
	})
}

function sendJson(res: ServerResponse, status: number, payload: unknown) {
	if (res.headersSent) return
	res.statusCode = status
	res.setHeader('content-type', 'application/json')
	res.end(JSON.stringify(payload))
}

function errorMessage(error: unknown) {
	return error instanceof Error ? error.message : String(error)
}
