import { TLAsset } from 'tldraw'
import { getCurrentFlags } from '../tla/utils/featureFlags'
import { multiplayerAssetStore } from './multiplayerAssetStore'
import { getVideoFirstFrame } from './videoFirstFrame'

vi.mock('./videoFirstFrame', () => ({ getVideoFirstFrame: vi.fn() }))
vi.mock('../tla/utils/featureFlags', () => ({ getCurrentFlags: vi.fn() }))

function setVideoFirstFrameFlag(enabled: boolean) {
	vi.mocked(getCurrentFlags).mockReturnValue({
		video_first_frame: { enabled },
	} as ReturnType<typeof getCurrentFlags>)
}

const resolver = multiplayerAssetStore().resolve
const FILE_SIZE = 1024 * 1024 * 2

describe('multiplayerAssetStore.resolve', () => {
	it('should return null if the asset has no src', async () => {
		const asset = { type: 'image', props: { w: 100, fileSize: FILE_SIZE } }
		expect(
			await resolver(asset as TLAsset, {
				screenScale: -1,
				steppedScreenScale: 1,
				dpr: 1,
				networkEffectiveType: '4g',
				shouldResolveToOriginal: false,
			})
		).toBe(null)
	})

	it('should return the original src for video types', async () => {
		const asset = {
			type: 'video',
			props: { src: 'http://assets.tldraw.dev/video.mp4', fileSize: FILE_SIZE },
		}
		expect(
			await resolver(asset as TLAsset, {
				screenScale: -1,
				steppedScreenScale: 1,
				dpr: 1,
				networkEffectiveType: '4g',
				shouldResolveToOriginal: false,
			})
		).toBe('http://assets.tldraw.dev/video.mp4')
	})

	it('should return the original src for images on external hosts', async () => {
		const asset = {
			type: 'image',
			props: { src: 'http://assets.not-tldraw.dev/image.jpg', w: 100, fileSize: 1000 },
		}
		expect(
			await resolver(asset as TLAsset, {
				screenScale: -1,
				steppedScreenScale: 1,
				dpr: 1,
				networkEffectiveType: '4g',
				shouldResolveToOriginal: false,
			})
		).toBe('http://assets.not-tldraw.dev/image.jpg')
	})

	it('should return a transformed URL for images at natural size', async () => {
		const asset = {
			type: 'image',
			props: { src: 'http://assets.tldraw.dev/image.jpg', w: 100, fileSize: 1000 },
		}
		expect(
			await resolver(asset as TLAsset, {
				screenScale: -1,
				steppedScreenScale: 1,
				dpr: 1,
				networkEffectiveType: '4g',
				shouldResolveToOriginal: false,
			})
		).toBe('https://tldrawusercontent.com/cdn-cgi/image/format=auto/image.jpg')
	})

	it.each([300 * 1024, FILE_SIZE, undefined])(
		'should resize a large image at a small display size with fileSize %s',
		async (fileSize) => {
			const asset = {
				type: 'image',
				props: {
					src: 'https://assets.tldraw.dev/image.png',
					w: 2500,
					h: 1800,
					mimeType: 'image/png',
					fileSize,
				},
			}
			expect(
				await resolver(asset as TLAsset, {
					screenScale: 0.125,
					steppedScreenScale: 0.125,
					dpr: 2,
					networkEffectiveType: '4g',
					shouldResolveToOriginal: false,
				})
			).toBe('https://tldrawusercontent.com/cdn-cgi/image/w=625,format=auto/image.png')
		}
	)

	it.each([
		{ scale: 0.5, dpr: 1, pixelRatio: 1, expected: 'w=1000,format=auto' },
		{ scale: 0.5, dpr: 2, pixelRatio: 1, expected: 'format=auto' },
		{ scale: 0.5, dpr: 1, pixelRatio: 2, expected: 'w=2000,format=auto' },
		{ scale: 0.749, dpr: 1, pixelRatio: 1, expected: 'w=1498,format=auto' },
		{ scale: 0.75, dpr: 1, pixelRatio: 1, expected: 'format=auto' },
		{ scale: 0.9, dpr: 1, pixelRatio: 1, expected: 'format=auto' },
	])(
		'should choose image dimensions for $scale scale, $dpr DPR and $pixelRatio pixel ratio',
		async ({ scale, dpr, pixelRatio, expected }) => {
			const asset = {
				type: 'image',
				props: {
					src: 'https://assets.tldraw.dev/image.png',
					w: 2000,
					h: 1500,
					mimeType: 'image/png',
					pixelRatio,
					fileSize: 1000,
				},
			}
			expect(
				await resolver(asset as TLAsset, {
					screenScale: scale,
					steppedScreenScale: scale,
					dpr,
					networkEffectiveType: '4g',
					shouldResolveToOriginal: false,
				})
			).toBe(`https://tldrawusercontent.com/cdn-cgi/image/${expected}/image.png`)
		}
	)

	it.each([
		{ mimeType: 'image/png', w: 399, h: 400, pixelRatio: 1, expected: 'format=auto' },
		{ mimeType: 'image/png', w: 400, h: 399, pixelRatio: 1, expected: 'format=auto' },
		{ mimeType: 'image/png', w: 400, h: 400, pixelRatio: 1, expected: 'w=200,format=auto' },
		{ mimeType: 'image/png', w: 200, h: 200, pixelRatio: 2, expected: 'w=200,format=auto' },
		{ mimeType: 'image/jpeg', w: 2000, h: 1500, pixelRatio: 1, expected: 'w=1000,format=auto' },
		{ mimeType: 'image/webp', w: 2000, h: 1500, pixelRatio: 1, expected: 'w=1000,format=auto' },
		{ mimeType: undefined, w: 2000, h: 1500, pixelRatio: 1, expected: 'w=1000,format=auto' },
	])(
		'should apply the size limit to $mimeType at $w × $h and pixel ratio $pixelRatio',
		async ({ mimeType, w, h, pixelRatio, expected }) => {
			const asset = {
				type: 'image',
				props: {
					src: 'https://assets.tldraw.dev/image',
					mimeType,
					w,
					h,
					pixelRatio,
					fileSize: FILE_SIZE,
				},
			}
			expect(
				await resolver(asset as TLAsset, {
					screenScale: 0.5,
					steppedScreenScale: 0.5,
					dpr: 1,
					networkEffectiveType: '4g',
					shouldResolveToOriginal: false,
				})
			).toBe(`https://tldrawusercontent.com/cdn-cgi/image/${expected}/image`)
		}
	)

	it('returns the original image URL when requested', async () => {
		const asset = { type: 'image', props: { src: 'http://assets.tldraw.dev/image.jpg', w: 100 } }
		expect(
			await resolver(asset as TLAsset, {
				screenScale: -1,
				steppedScreenScale: 1,
				dpr: 1,
				networkEffectiveType: '4g',
				shouldResolveToOriginal: true,
			})
		).toBe('http://assets.tldraw.dev/image.jpg')
	})

	it('should return the original src if it does not start with http or https', async () => {
		const asset = { type: 'image', props: { src: 'data:somedata', w: 100, fileSize: FILE_SIZE } }
		expect(
			await resolver(asset as TLAsset, {
				screenScale: -1,
				steppedScreenScale: 1,
				dpr: 1,
				networkEffectiveType: '4g',
				shouldResolveToOriginal: false,
			})
		).toBe('data:somedata')
	})

	it.each(['image/gif', 'image/avif', 'image/png'])(
		'should return the original src for animated %s images',
		async (mimeType) => {
			const asset = {
				type: 'image',
				props: {
					src: 'http://assets.tldraw.dev/animated.gif',
					mimeType,
					isAnimated: true,
					w: 2000,
					h: 1500,
					fileSize: FILE_SIZE,
				},
			}
			expect(
				await resolver(asset as TLAsset, {
					screenScale: -1,
					steppedScreenScale: 1,
					dpr: 1,
					networkEffectiveType: '4g',
					shouldResolveToOriginal: false,
				})
			).toBe('http://assets.tldraw.dev/animated.gif')
		}
	)

	it('should serve vector images directly without cdn-cgi transformation', async () => {
		const asset = {
			type: 'image',
			props: {
				src: 'http://assets.tldraw.dev/vector.svg',
				mimeType: 'image/svg+xml',
				w: 2000,
				h: 1500,
				fileSize: FILE_SIZE,
			},
		}
		expect(
			await resolver(asset as TLAsset, {
				screenScale: -1,
				steppedScreenScale: 1,
				dpr: 1,
				networkEffectiveType: '4g',
				shouldResolveToOriginal: false,
			})
		).toBe('https://tldrawusercontent.com/vector.svg')
	})

	it('returns null for an unsupported document asset', async () => {
		const asset = {
			type: 'document',
			props: { src: 'http://assets.tldraw.dev/doc.pdf', w: 100, fileSize: FILE_SIZE },
		}
		expect(
			await resolver(asset as TLAsset, {
				screenScale: -1,
				steppedScreenScale: 1,
				dpr: 1,
				networkEffectiveType: '4g',
				shouldResolveToOriginal: false,
			})
		).toBe(null)
	})

	it('should handle if network compensation is not available and zoom correctly', async () => {
		const asset = {
			type: 'image',
			props: {
				src: 'http://assets.tldraw.dev/image.png',
				w: 1000,
				h: 800,
				mimeType: 'image/png',
				fileSize: FILE_SIZE,
			},
		}
		expect(
			await resolver(asset as TLAsset, {
				screenScale: -1,
				steppedScreenScale: 0.5,
				dpr: 2,
				networkEffectiveType: null,
				shouldResolveToOriginal: false,
			})
		).toBe('https://tldrawusercontent.com/cdn-cgi/image/format=auto/image.png')
	})

	it('should handle network compensation and zoom correctly', async () => {
		const asset = {
			type: 'image',
			props: {
				src: 'http://assets.tldraw.dev/image.png',
				w: 1000,
				h: 800,
				mimeType: 'image/png',
				fileSize: FILE_SIZE,
			},
		}
		expect(
			await resolver(asset as TLAsset, {
				screenScale: -1,
				steppedScreenScale: 0.5,
				dpr: 2,
				networkEffectiveType: '3g',
				shouldResolveToOriginal: false,
			})
		).toBe('https://tldrawusercontent.com/cdn-cgi/image/w=500,format=auto/image.png')
	})

	it('should not scale image above natural size', async () => {
		const asset = {
			type: 'image',
			props: {
				src: 'https://assets.tldraw.dev/image.png',
				w: 1000,
				h: 800,
				mimeType: 'image/png',
				fileSize: FILE_SIZE,
			},
		}
		expect(
			await resolver(asset as TLAsset, {
				screenScale: -1,
				steppedScreenScale: 5,
				dpr: 1,
				networkEffectiveType: '4g',
				shouldResolveToOriginal: false,
			})
		).toBe('https://tldrawusercontent.com/cdn-cgi/image/format=auto/image.png')
	})
})

describe('multiplayerAssetStore.upload', () => {
	const asset = {} as TLAsset
	const frame = new Blob(['frame'], { type: 'image/jpeg' })
	const video = new File(['video'], 'holiday.mp4', { type: 'video/mp4' })
	const store = multiplayerAssetStore({ getFileId: () => 'file-1', getToken: async () => 'token' })

	let respond: (url: string) => Response | Promise<Response>
	const fetchSpy = vi.spyOn(window, 'fetch')
	const uploads = () =>
		fetchSpy.mock.calls.map(([url, init]) => ({
			url: String(url),
			body: init!.body,
			authorization: (init!.headers as Record<string, string>).Authorization,
		}))

	beforeEach(() => {
		respond = () => new Response('{}')
		fetchSpy.mockReset().mockImplementation(async (url) => respond(String(url)))
		vi.mocked(getVideoFirstFrame).mockReset().mockResolvedValue(frame)
		setVideoFirstFrameFlag(true)
		vi.spyOn(console, 'warn').mockImplementation(() => {})
	})

	afterAll(() => fetchSpy.mockRestore())

	it("saves a video's first frame under the video's name, with the same access check", async () => {
		const { src, meta } = await store.upload(asset, video)
		expect(src).toMatch(/^https:\/\/tldrawusercontent\.com\/[\w-]+-holiday-mp4$/)
		expect(meta).toEqual({ fileId: 'file-1' })
		await vi.waitFor(() => expect(uploads()).toHaveLength(2))
		expect(uploads()).toEqual([
			{ url: `${src}?fileId=file-1`, body: video, authorization: 'Bearer token' },
			{ url: `${src}-frame?fileId=file-1`, body: frame, authorization: 'Bearer token' },
		])
	})

	it('saves no frame while the video_first_frame flag is off', async () => {
		setVideoFirstFrameFlag(false)
		await store.upload(asset, video)
		expect(getVideoFirstFrame).not.toHaveBeenCalled()
		expect(uploads()).toHaveLength(1)
	})

	it("uploads the video when the flags don't name video_first_frame yet", async () => {
		vi.mocked(getCurrentFlags).mockReturnValue({} as ReturnType<typeof getCurrentFlags>)
		await expect(store.upload(asset, video)).resolves.toMatchObject({ meta: { fileId: 'file-1' } })
		expect(uploads()).toHaveLength(1)
	})

	it('saves no frame for an image', async () => {
		await store.upload(asset, new File(['image'], 'photo.png', { type: 'image/png' }))
		expect(getVideoFirstFrame).not.toHaveBeenCalled()
		expect(uploads()).toHaveLength(1)
	})

	it("doesn't wait for the frame", async () => {
		vi.mocked(getVideoFirstFrame).mockReturnValue(new Promise(() => {}))
		await expect(store.upload(asset, video)).resolves.toMatchObject({ meta: { fileId: 'file-1' } })
	})

	it('keeps the video when its frame cannot be made or saved', async () => {
		vi.mocked(getVideoFirstFrame).mockRejectedValueOnce(new Error('no frame'))
		await expect(store.upload(asset, video)).resolves.toHaveProperty('src')
		await vi.waitFor(() => expect(console.warn).toHaveBeenCalledTimes(1))

		respond = (url) => new Response('{}', { status: url.includes('-frame') ? 500 : 200 })
		await expect(store.upload(asset, video)).resolves.toHaveProperty('src')
		await vi.waitFor(() => expect(console.warn).toHaveBeenCalledTimes(2))
	})

	it('saves no frame for a video that failed to upload', async () => {
		respond = () => new Response('{}', { status: 403 })
		await expect(store.upload(asset, video)).rejects.toThrow('Failed to upload asset')
		expect(getVideoFirstFrame).not.toHaveBeenCalled()
	})

	it("leaves room for the frame's suffix in a long name", async () => {
		const long = new File(['video'], `${'a'.repeat(2000)}.mp4`, { type: 'video/mp4' })
		const { src } = await store.upload(asset, long)
		expect(`${src.split('/').pop()}-frame`).toHaveLength(1024)
	})
})
