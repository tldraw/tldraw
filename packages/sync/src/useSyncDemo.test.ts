import { beforeEach, describe, expect, it, vi } from 'vitest'

// Mock modules before imports
vi.mock('./useSync')
vi.mock('react', async () => {
	const actual = await vi.importActual('react')
	return {
		...actual,
		useMemo: vi.fn((fn, _deps) => fn()),
		useCallback: vi.fn((fn, _deps) => fn),
	}
})
vi.mock('tldraw', async () => {
	const actual = await vi.importActual('tldraw')
	return {
		...actual,
		useShallowObjectIdentity: vi.fn((obj) => obj),
		uniqueId: vi.fn(() => 'mock-unique-id'),
		getHashForString: vi.fn((str) => `hash-${str}`),
	}
})

import {
	TLAsset,
	defaultBindingUtils,
	defaultShapeUtils,
	getHashForString,
	uniqueId,
	useShallowObjectIdentity,
} from 'tldraw'
import { useSync } from './useSync'
import { useSyncDemo } from './useSyncDemo'

// Mock fetch globally
const mockFetch = vi.fn() as any
global.fetch = mockFetch

// Mock console.error and alert to avoid noise in tests
const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {})

describe('useSyncDemo', () => {
	beforeEach(() => {
		vi.clearAllMocks()
		consoleSpy.mockClear()
		alertSpy.mockClear()
		vi.mocked(useSync).mockReturnValue({ status: 'loading' } as any)
		vi.mocked(useShallowObjectIdentity).mockImplementation((obj) => obj)
		vi.mocked(uniqueId).mockReturnValue('mock-unique-id')
		vi.mocked(getHashForString).mockImplementation((str) => `hash-${str}`)
	})

	describe('core functionality', () => {
		it('should construct correct URI with room ID encoding', () => {
			const roomIdWithSpecialChars = 'room with spaces & symbols!'
			useSyncDemo({ roomId: roomIdWithSpecialChars })

			const useSyncCall = vi.mocked(useSync).mock.calls[0][0]
			expect(useSyncCall.uri).toBe(
				'https://demo.tldraw.xyz/connect/room%20with%20spaces%20%26%20symbols!'
			)
			expect(useSyncCall.roomId).toBe(roomIdWithSpecialChars)
		})

		it('should use custom host when provided', () => {
			const customHost = 'https://custom.server.com'
			useSyncDemo({ roomId: 'test-room', host: customHost })

			const useSyncCall = vi.mocked(useSync).mock.calls[0][0]
			expect(useSyncCall.uri).toBe(`${customHost}/connect/test-room`)
		})

		it('appends a custom shape type after all default shape utils', () => {
			const customShapeUtils = [{ type: 'custom-shape' } as any]
			useSyncDemo({ roomId: 'test-room', shapeUtils: customShapeUtils } as any)

			const useSyncCall = vi.mocked(useSync).mock.calls[0][0]
			expect((useSyncCall as any).shapeUtils).toEqual([...defaultShapeUtils, ...customShapeUtils])
		})

		it('appends a custom binding type after all default binding utils', () => {
			const customBindingUtils = [{ type: 'custom-binding' } as any]
			useSyncDemo({ roomId: 'test-room', bindingUtils: customBindingUtils } as any)

			const useSyncCall = vi.mocked(useSync).mock.calls[0][0]
			expect((useSyncCall as any).bindingUtils).toEqual([
				...defaultBindingUtils,
				...customBindingUtils,
			])
		})
	})

	describe('asset upload restrictions', () => {
		it.each(['https://demo.tldraw.xyz', 'https://demo.tldraw.com', 'tldraw.com', 'tldraw.xyz'])(
			'blocks uploads to %s before sending any data',
			async (host) => {
				useSyncDemo({ roomId: 'test-room', host })

				const useSyncCall = vi.mocked(useSync).mock.calls[0][0]
				const assetStore = useSyncCall.assets
				const file = new File(['test content'], 'test-file.jpg')

				await expect(assetStore.upload({} as TLAsset, file)).rejects.toThrow(
					'Uploading images is disabled in this demo.'
				)
				expect(mockFetch).not.toHaveBeenCalled()
				expect(alertSpy).toHaveBeenCalledWith('Uploading images is disabled in this demo.')
			}
		)

		it('should allow uploads for non-tldraw domains', async () => {
			useSyncDemo({ roomId: 'test-room', host: 'https://demo.server.com' })

			const useSyncCall = vi.mocked(useSync).mock.calls[0][0]
			const assetStore = useSyncCall.assets
			const file = new File(['test content'], 'test-file.jpg')

			vi.mocked(mockFetch).mockResolvedValueOnce(new Response())
			vi.mocked(uniqueId).mockReturnValueOnce('unique-123')

			const result = await assetStore.upload({} as TLAsset, file)

			expect(mockFetch).toHaveBeenCalledWith(
				'https://demo.server.com/uploads/unique-123-test-file-jpg',
				expect.objectContaining({ method: 'POST', body: file })
			)
			expect(result).toEqual({ src: 'https://demo.server.com/uploads/unique-123-test-file-jpg' })
		})

		it('should reject the upload when the server responds with an error status', async () => {
			useSyncDemo({ roomId: 'test-room', host: 'https://demo.server.com' })

			const useSyncCall = vi.mocked(useSync).mock.calls[0][0]
			const assetStore = useSyncCall.assets
			const file = new File(['test content'], 'test-file.jpg')

			// a rejected upload resolves the fetch; the asset must not point at a URL that was never stored
			vi.mocked(mockFetch).mockResolvedValueOnce(new Response(null, { status: 409 }))

			await expect(assetStore.upload({} as TLAsset, file)).rejects.toThrow('409')
		})
	})

	describe('asset resolution', () => {
		function resolveImage(props: Record<string, unknown>, scale: number) {
			const assetStore = vi.mocked(useSync).mock.calls[0][0].assets
			const asset = {
				type: 'image',
				props: { src: 'https://demo.tldraw.xyz/uploads/image', ...props },
			}
			return assetStore.resolve!(asset as TLAsset, {
				screenScale: scale,
				steppedScreenScale: scale,
				dpr: 1,
				networkEffectiveType: '4g',
				shouldResolveToOriginal: false,
			})
		}

		it.each([
			{ mimeType: 'image/png', w: 2000, h: 1500, fileSize: 1000, scale: 0.5, expected: '?w=1000' },
			{ mimeType: 'image/jpeg', w: 2000, h: 1500, fileSize: 1000, scale: 0.5, expected: '?w=1000' },
			{ mimeType: 'image/webp', w: 2000, h: 1500, fileSize: 1000, scale: 0.5, expected: '?w=1000' },
			{ mimeType: 'image/jpeg', w: 399, h: 400, fileSize: 1000, scale: 0.5, expected: '' },
			{ mimeType: 'image/jpeg', w: 2000, h: 1500, fileSize: 1000, scale: 0.75, expected: '' },
		])(
			'resolves $mimeType at $w × $h and $scale scale with query "$expected"',
			async ({ expected, scale, ...props }) => {
				useSyncDemo({ roomId: 'test-room', host: 'https://demo.server.com' })
				expect(await resolveImage(props, scale)).toBe(
					`https://images.tldraw.xyz/demo.tldraw.xyz/uploads/image${expected}`
				)
			}
		)
	})

	describe('bookmark asset creation', () => {
		it('should create bookmark assets with metadata when successful', async () => {
			const mockEditor = { registerExternalAssetHandler: vi.fn() } as any
			useSyncDemo({ roomId: 'test-room', host: 'https://demo.server.com' })

			const useSyncCall = vi.mocked(useSync).mock.calls[0][0]
			useSyncCall.onMount!(mockEditor)

			expect(mockEditor.registerExternalAssetHandler).toHaveBeenCalledExactlyOnceWith(
				'url',
				expect.any(Function)
			)
			const handlerFunction = mockEditor.registerExternalAssetHandler.mock.calls[0][1]
			const testUrl = 'https://example.com/path?q=one&other=two#section'
			const mockMeta = { title: 'Example', description: 'Test' }

			vi.mocked(mockFetch).mockResolvedValueOnce({
				json: () => Promise.resolve(mockMeta),
			} as Response)
			vi.mocked(getHashForString).mockReturnValueOnce('url-hash-123')

			const result = await handlerFunction({ url: testUrl })

			expect(mockFetch).toHaveBeenCalledExactlyOnceWith(expect.any(URL), { method: 'POST' })
			const [request] = mockFetch.mock.calls[0]
			expect(request.origin + request.pathname).toBe('https://demo.server.com/bookmarks/unfurl')
			expect(request.searchParams.getAll('url')).toEqual([testUrl])
			expect(result.props.description).toBe('Test')
			expect(result.type).toBe('bookmark')
			expect(result.props.src).toBe(testUrl)
			expect(result.props.title).toBe('Example')
		})

		it('should handle bookmark creation errors gracefully', async () => {
			const mockEditor = { registerExternalAssetHandler: vi.fn() } as any
			useSyncDemo({ roomId: 'test-room' })

			const useSyncCall = vi.mocked(useSync).mock.calls[0][0]
			useSyncCall.onMount!(mockEditor)

			const handlerFunction = mockEditor.registerExternalAssetHandler.mock.calls[0][1]
			const testUrl = 'https://example.com'

			vi.mocked(mockFetch).mockRejectedValueOnce(new Error('Network error'))
			vi.mocked(getHashForString).mockReturnValueOnce('url-hash-123')

			const result = await handlerFunction({ url: testUrl })

			expect(consoleSpy).toHaveBeenCalledWith(expect.any(Error))
			expect(result).toMatchObject({
				type: 'bookmark',
				props: { src: testUrl, title: '', description: '', image: '', favicon: '' },
			})
		})
	})

	describe('file name sanitization', () => {
		it('should sanitize file names in upload URLs', async () => {
			useSyncDemo({ roomId: 'test-room', host: 'https://demo.server.com' })

			const useSyncCall = vi.mocked(useSync).mock.calls[0][0]
			const assetStore = useSyncCall.assets
			const file = new File(['test'], 'file with spaces & symbols!.jpg')

			vi.mocked(mockFetch).mockResolvedValueOnce(new Response())
			vi.mocked(uniqueId).mockReturnValueOnce('unique-123')

			await assetStore.upload({} as TLAsset, file)

			expect(mockFetch).toHaveBeenCalledWith(
				'https://demo.server.com/uploads/unique-123-file-with-spaces---symbols--jpg',
				expect.any(Object)
			)
		})
	})
})
