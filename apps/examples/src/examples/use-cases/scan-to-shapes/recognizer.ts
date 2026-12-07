import { parseRecognition } from './recognitionPrompt'
import type { ScanRecognizer } from './scanTypes'

/** Thrown when there is no recognizer to ask, as opposed to one that tried and failed. */
export class RecognizerUnavailableError extends Error {}

/**
 * A recognizer backed by an HTTP endpoint that holds the model key. In development that endpoint
 * is served by the examples dev server (see `scan-recognizer-plugin.ts`); an app would point this
 * at its own backend.
 */
export function createEndpointRecognizer(url: string): ScanRecognizer {
	return async ({ image, width, height }) => {
		let response: Response
		try {
			response = await fetch(url, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ image: await toBase64(image), mediaType: image.type }),
			})
		} catch {
			throw new RecognizerUnavailableError('The recognizer could not be reached.')
		}

		// A static host answers an unknown path with a 404 or with the app's own HTML.
		const isJson = response.headers.get('content-type')?.includes('application/json')
		if (!isJson || response.status === 404) {
			throw new RecognizerUnavailableError('This site has no recognizer.')
		}

		const result = (await response.json()) as { elements?: unknown; message?: string }
		if (response.status === 501) {
			throw new RecognizerUnavailableError(result.message ?? 'The recognizer is not set up.')
		}
		if (!response.ok) throw new Error(result.message ?? 'The recognizer failed.')
		return parseRecognition(result, width, height)
	}
}

function toBase64(blob: Blob) {
	return new Promise<string>((resolve, reject) => {
		const reader = new FileReader()
		reader.onload = () => resolve((reader.result as string).split(',', 2)[1])
		reader.onerror = () => reject(reader.error)
		reader.readAsDataURL(blob)
	})
}
