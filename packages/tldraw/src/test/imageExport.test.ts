import { AssetRecordType, TLAssetId, TLAssetStore, createShapeId } from '@tldraw/editor'
import { vi } from 'vitest'
import { TestEditor } from './TestEditor'

vi.useRealTimers()

const ORIGINAL_SRC = 'https://uploads.example.com/teddy.png'
const RESIZED_SRC = 'https://cdn.example.com/resized/teddy.png'

// A one-pixel PNG, so the embedded data URI is recognisably the fetched image.
const PIXEL = Uint8Array.from(
	atob(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='
	),
	(c) => c.charCodeAt(0)
)

let editor: TestEditor
let responses: Record<string, () => Response>

function createImage(editor: TestEditor) {
	const assetId = AssetRecordType.createId('teddy') as TLAssetId
	editor.createAssets([
		{
			id: assetId,
			typeName: 'asset',
			type: 'image',
			props: {
				w: 100,
				h: 100,
				name: 'teddy.png',
				isAnimated: false,
				mimeType: 'image/png',
				src: ORIGINAL_SRC,
			},
			meta: {},
		},
	])
	const shapeId = createShapeId('teddy')
	editor.createShape({ id: shapeId, type: 'image', props: { w: 100, h: 100, assetId } })
	return shapeId
}

beforeEach(() => {
	responses = {}
	vi.spyOn(window, 'fetch').mockImplementation(async (input) => {
		const make = responses[String(input)]
		return make ? make() : new Response('not found', { status: 404 })
	})
	vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
	editor?.dispose()
	vi.restoreAllMocks()
})

function pngResponse() {
	return new Response(PIXEL, { headers: { 'content-type': 'image/png' } })
}

describe('image export', () => {
	it('falls back to the asset src when the resolved url fails', async () => {
		const assets: TLAssetStore = {
			upload: async () => ({ src: '' }),
			resolve: () => RESIZED_SRC,
		}
		editor = new TestEditor({}, { assets })
		const id = createImage(editor)
		responses[RESIZED_SRC] = () => new Response('transform failed', { status: 500 })
		responses[ORIGINAL_SRC] = pngResponse

		const result = await editor.getSvgString([id])

		expect(result?.svg).toContain('data:image/png;base64,')
	})

	it('does not keep a failed fetch for later exports of the same asset', async () => {
		editor = new TestEditor()
		const id = createImage(editor)
		responses[ORIGINAL_SRC] = () => new Response('unavailable', { status: 503 })

		const failed = await editor.getSvgString([id])
		expect(failed?.svg).not.toContain('<image')

		responses[ORIGINAL_SRC] = pngResponse
		const retried = await editor.getSvgString([id])
		expect(retried?.svg).toContain('data:image/png;base64,')
	})
})
