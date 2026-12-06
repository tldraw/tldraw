import { AssetRecordType, createShapeId, MediaHelpers } from '@tldraw/editor'
import { vi } from 'vitest'
import { TestEditor } from './TestEditor'

vi.useRealTimers()

it.each(['image', 'video'] as const)(
	'resolves %s at each export size and shares matching requests',
	async (type) => {
		const editor = new TestEditor()
		const assetId = AssetRecordType.createId()
		const mimeType = type === 'image' ? 'image/png' : 'video/mp4'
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
					mimeType,
					src: 'asset:media',
				},
			},
		])
		const ids = [100, 100, 200].map((w, i) => {
			const id = createShapeId()
			editor.createShape({ id, type, x: i * 220, props: { assetId, w, h: 100 } })
			return id
		})
		const url = (scale: number) => 'data:image/png;base64,' + btoa(String(scale))
		const resolve = vi
			.spyOn(editor, 'resolveAssetUrl')
			.mockImplementation(async (_, opts) => url(opts.screenScale ?? 1))
		vi.spyOn(MediaHelpers, 'loadVideo').mockImplementation(async (src) =>
			Object.assign(document.createElement('video'), { src })
		)
		vi.spyOn(MediaHelpers, 'getVideoFrameAsDataUrl').mockImplementation(async (video) => video.src)
		try {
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
		} finally {
			vi.restoreAllMocks()
			editor.dispose()
		}
	}
)
