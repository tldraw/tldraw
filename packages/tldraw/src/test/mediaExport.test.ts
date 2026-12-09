import { AssetRecordType, createShapeId, MediaHelpers } from '@tldraw/editor'
import { vi } from 'vitest'
import { TestEditor } from './TestEditor'

vi.useRealTimers()

let editor: TestEditor

afterEach(() => {
	vi.unstubAllGlobals()
	vi.restoreAllMocks()
	editor.dispose()
})

function url(value: number) {
	return 'data:image/png;base64,' + btoa(String(value))
}

function setup(type: 'image' | 'video') {
	editor = new TestEditor()
	const assetId = AssetRecordType.createId()
	editor.createAssets([
		{
			id: assetId,
			type,
			typeName: 'asset',
			meta: {},
			props: {
				w: 100,
				h: 100,
				name: 'media',
				isAnimated: type === 'video',
				mimeType: type === 'image' ? 'image/png' : 'video/mp4',
				src: 'asset:media',
			},
		},
	])
	const ids = [100, 100, 200].map((w, i) => {
		const id = createShapeId()
		editor.createShape({ id, type, x: i * 220, props: { assetId, w, h: 100 } })
		return id
	})
	const resolve = vi.spyOn(editor, 'resolveAssetUrl')
	const fetch = vi.fn(async () => ({
		ok: true,
		blob: async () => new Blob(['image'], { type: 'image/png' }),
	}))
	vi.stubGlobal('fetch', fetch)
	vi.spyOn(MediaHelpers, 'loadVideo').mockImplementation(async (src) =>
		Object.assign(document.createElement('video'), { src })
	)
	const frame = vi
		.spyOn(MediaHelpers, 'getVideoFrameAsDataUrl')
		.mockImplementation(async (video) => video.src)
	return { ids, resolve, convert: type === 'image' ? fetch : frame }
}

describe.each(['image', 'video'] as const)('%s export', (type) => {
	it('resolves each width once and retries failed requests on later exports', async () => {
		const { ids, resolve } = setup(type)
		resolve.mockImplementation(async (_, opts) => url(opts.screenScale ?? 1))
		const first = await editor.getSvgString(ids, { scale: 1 })
		expect(first!.svg).toContain(url(1))
		expect(first!.svg).toContain(url(2))
		expect(resolve).toHaveBeenCalledTimes(2)
		const log = vi.spyOn(console, 'error').mockImplementation(() => {})
		resolve.mockRejectedValueOnce(new Error('Unavailable'))
		const missing = await editor.getSvgString([ids[0]], { scale: 3 })
		expect(missing!.svg).not.toContain('<image')
		expect(log).toHaveBeenCalled()
		const retry = await editor.getSvgString([ids[0]], { scale: 3 })
		expect(retry!.svg).toContain(url(3))
	})

	it('keeps concurrent exports at different pixel ratios independent', async () => {
		const { ids, resolve } = setup(type)
		resolve.mockImplementation(async (_, opts) => url(opts.dpr ?? 1))
		const [one, two] = await Promise.all([
			editor.getSvgString([ids[0]], { pixelRatio: 1 }),
			editor.getSvgString([ids[0]], { pixelRatio: 2 }),
		])
		expect(one!.svg).toContain(url(1))
		expect(two!.svg).toContain(url(2))
	})

	it('converts a shared URL once across widths, then refreshes it on the next export', async () => {
		const { ids, resolve, convert } = setup(type)
		resolve.mockResolvedValue('https://example.com/media')
		const first = await editor.getSvgString(ids)
		expect(first!.svg.match(/<image /g)).toHaveLength(3)
		expect(resolve).toHaveBeenCalledTimes(2)
		expect(convert).toHaveBeenCalledTimes(1)
		await editor.getSvgString(ids)
		expect(convert).toHaveBeenCalledTimes(2)
	})

	it('skips a failed conversion without dropping other sources', async () => {
		const { ids, resolve, convert } = setup(type)
		resolve.mockImplementation(async (_, opts) => 'https://example.com/' + opts.screenScale)
		convert.mockRejectedValueOnce(new Error('Unavailable'))
		vi.spyOn(console, 'error').mockImplementation(() => {})
		const distinct = [ids[0], ids[2]]
		const partial = await editor.getSvgString(distinct)
		expect(partial!.svg.match(/<image /g)).toHaveLength(1)
		const retry = await editor.getSvgString(distinct)
		expect(retry!.svg.match(/<image /g)).toHaveLength(2)
	})
})
