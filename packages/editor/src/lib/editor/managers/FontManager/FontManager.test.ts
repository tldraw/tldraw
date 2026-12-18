import {
	TLFontFace,
	TLParentId,
	TLShape,
	TLShapeId,
	createShapeId,
	toRichText,
} from '@tldraw/tlschema'
import { FileHelpers, IndexKey } from '@tldraw/utils'
import { Mock, Mocked, vi } from 'vitest'
import { Editor } from '../../Editor'
import { ShapeUtil } from '../../shapes/ShapeUtil'
import { clearFontFaceCacheForTests, FontManager } from './FontManager'

// Mock the Editor class
vi.mock('../../Editor')

// Mock globals
global.FontFace = vi.fn().mockImplementation(function (family: any, src: any, descriptors: any) {
	return {
		family,
		src,
		...descriptors,
		load: vi.fn(() => Promise.resolve()),
	}
})

Object.defineProperty(global.document, 'fonts', {
	value: {
		add: vi.fn(),
		[Symbol.iterator]: vi.fn(() => [].values()),
	},
	configurable: true,
})

global.queueMicrotask = vi.fn((fn) => Promise.resolve().then(fn))

describe('FontManager', () => {
	let editor: Mocked<Editor>
	let fontManager: FontManager
	let mockAssetUrls: { [key: string]: string }
	let mockShapeFontFacesCacheGet: Mock
	let mockShapeFontLoadStateCacheGet: Mock

	const createMockFont = (overrides: Partial<TLFontFace> = {}): TLFontFace => ({
		family: 'Test Font',
		src: { url: 'test-font.woff2' },
		...overrides,
	})

	const createMockShape = (id: TLShapeId = createShapeId('test')): TLShape => ({
		id,
		type: 'text',
		x: 0,
		y: 0,
		rotation: 0,
		index: 'a1' as IndexKey,
		parentId: 'page:page' as TLParentId,
		opacity: 1,
		isLocked: false,
		meta: {},
		props: {
			color: 'black',
			size: 'xl',
			font: 'serif',
			textAlign: 'middle',
			w: 100,
			richText: toRichText('❤️'),
			scale: 2,
			autoSize: true,
		},
		typeName: 'shape' as const,
	})

	beforeEach(() => {
		vi.clearAllMocks()
		clearFontFaceCacheForTests()

		mockAssetUrls = {
			'test-font.woff2': 'https://example.com/fonts/test-font.woff2',
		}

		const mockShapeUtil = {
			getFontFaces: vi.fn(() => []),
		}

		mockShapeFontFacesCacheGet = vi.fn(() => [])
		mockShapeFontLoadStateCacheGet = vi.fn(() => ({ get: vi.fn(() => []) }))

		const mockStore = {
			createComputedCache: vi.fn(() => ({
				get: mockShapeFontFacesCacheGet,
			})),
			createCache: vi.fn(() => ({
				get: mockShapeFontLoadStateCacheGet,
			})),
		}

		editor = {
			store: mockStore,
			getShapeUtil: vi.fn(() => mockShapeUtil),
			getCurrentPageShapeIds: vi.fn(() => new Set()),
			getShape: vi.fn(),
			getContainerDocument: vi.fn(() => document),
			timers: { requestAnimationFrame: vi.fn() },
			isDisposed: false,
		} as any

		fontManager = new FontManager(editor, mockAssetUrls)
	})

	describe('constructor', () => {
		it('loads the original URL without an asset map', async () => {
			const manager = new FontManager(editor)
			await manager.ensureFontIsLoaded(createMockFont())
			expect(global.FontFace).toHaveBeenCalledWith(
				'Test Font',
				'url("test-font.woff2")',
				expect.any(Object)
			)
			expect(vi.mocked(document.fonts.add).mock.calls[0][0].load).toHaveBeenCalledTimes(1)
		})
	})

	describe('dispose', () => {
		it('clears font state and caches', async () => {
			const font = createMockFont()
			const shapeId = createShapeId('test')
			mockShapeFontFacesCacheGet.mockReturnValue([font])
			const firstPromise = fontManager.ensureFontIsLoaded(font)

			expect(fontManager.getShapeFontFaces(shapeId)).toEqual([font])
			fontManager.trackFontsForShape(shapeId)
			fontManager.requestFonts([font])
			await firstPromise
			fontManager.dispose()
			fontManager.requestFonts([font])
			const secondPromise = fontManager.ensureFontIsLoaded(font)

			expect(fontManager.getShapeFontFaces(shapeId)).toEqual([])
			fontManager.trackFontsForShape(shapeId)
			expect(mockShapeFontFacesCacheGet).toHaveBeenCalledTimes(1)
			expect(mockShapeFontLoadStateCacheGet).toHaveBeenCalledTimes(1)
			expect(queueMicrotask).toHaveBeenCalledTimes(2)
			expect(secondPromise).not.toBe(firstPromise)

			await secondPromise
		})

		it('ignores font load failures after disposal', async () => {
			const font = createMockFont()
			const error = new Error('Font load failed')
			let rejectLoad: (err: Error) => void = () => {}
			;(global.FontFace as Mock).mockImplementationOnce(function (family, src, descriptors) {
				return {
					family,
					src,
					...descriptors,
					load: vi.fn(
						() =>
							new Promise<void>((_, reject) => {
								rejectLoad = reject
							})
					),
				}
			})
			const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
			const debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {})

			const promise = fontManager.ensureFontIsLoaded(font)
			fontManager.dispose()
			rejectLoad(error)

			await expect(promise).resolves.toBeUndefined()
			expect(errorSpy).not.toHaveBeenCalled()
			expect(debugSpy).toHaveBeenCalledWith(
				`Font "${font.family}" load interrupted by editor dispose`,
				error
			)
			errorSpy.mockRestore()
			debugSpy.mockRestore()
		})

		it('ignores font loads that finish after disposal', async () => {
			const font = createMockFont()
			let resolveLoad: () => void = () => {}
			;(global.FontFace as Mock).mockImplementationOnce(function (family, src, descriptors) {
				return {
					family,
					src,
					...descriptors,
					load: vi.fn(
						() =>
							new Promise<void>((resolve) => {
								resolveLoad = resolve
							})
					),
				}
			})
			const debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {})

			const promise = fontManager.ensureFontIsLoaded(font)
			fontManager.dispose()
			resolveLoad()

			await expect(promise).resolves.toBeUndefined()
			// only the creation-time add from findOrCreateFontFace, not a second
			// post-load add after dispose
			expect(document.fonts.add).toHaveBeenCalledTimes(1)
			expect(debugSpy).toHaveBeenCalledWith(
				`Font "${font.family}" load interrupted by editor dispose`
			)
			debugSpy.mockRestore()
		})
	})

	describe('getShapeFontFaces', () => {
		it('should return empty array when no fonts found', () => {
			const shape = createMockShape()
			const result = fontManager.getShapeFontFaces(shape)
			expect(result).toEqual([])
		})

		it('returns the faces cached for the requested id', () => {
			const id = createShapeId('label')
			const face = createMockFont()
			mockShapeFontFacesCacheGet.mockImplementation((key) => (key === id ? [face] : []))
			expect(fontManager.getShapeFontFaces(id)).toEqual([face])
		})
	})

	describe('trackFontsForShape', () => {
		it('tracks the same load state for a shape and its id', () => {
			const shape = createMockShape()
			fontManager.trackFontsForShape(shape)
			fontManager.trackFontsForShape(shape.id)
			expect(mockShapeFontLoadStateCacheGet.mock.calls).toEqual([[shape.id], [shape.id]])
		})
	})

	describe('loadRequiredFontsForCurrentPage', () => {
		it('should complete without error when no fonts needed', async () => {
			await expect(fontManager.loadRequiredFontsForCurrentPage()).resolves.toBeUndefined()
		})

		it('only queries the font cache for utils that can supply fonts', async () => {
			const plain = createMockShape(createShapeId('plain'))
			const custom = createMockShape(createShapeId('custom'))
			editor.getCurrentPageShapeIds.mockReturnValue(new Set([plain.id, custom.id]))
			editor.getShape.mockReturnValueOnce(plain).mockReturnValueOnce(custom)
			editor.getShapeUtil.mockReturnValueOnce(ShapeUtil.prototype)

			await fontManager.loadRequiredFontsForCurrentPage()
			expect(mockShapeFontFacesCacheGet.mock.calls).toEqual([[custom.id]])
		})

		it('loads every distinct face at the limit and none above it', async () => {
			const shapes = ['a', 'b', 'c'].map((key) => createMockShape(createShapeId(key)))
			const first = createMockFont({ family: 'First' })
			const second = createMockFont({ family: 'Second' })
			editor.getCurrentPageShapeIds.mockReturnValue(new Set(shapes.map((shape) => shape.id)))
			editor.getShape.mockImplementation((id) => shapes.find((shape) => shape.id === id))
			mockShapeFontFacesCacheGet.mockImplementation((id) =>
				id === shapes[1].id ? [second] : [first]
			)
			const load = vi.spyOn(fontManager, 'ensureFontIsLoaded').mockResolvedValue(undefined)
			try {
				await fontManager.loadRequiredFontsForCurrentPage(1)
				expect(load).not.toHaveBeenCalled()
				await fontManager.loadRequiredFontsForCurrentPage(2)
				expect(load.mock.calls).toEqual([[first], [second]])
			} finally {
				load.mockRestore()
			}
		})
	})

	describe('ensureFontIsLoaded', () => {
		it('loads the resolved font URL and registers the loaded face', async () => {
			await fontManager.ensureFontIsLoaded(createMockFont())
			expect(global.FontFace).toHaveBeenCalledWith(
				'Test Font',
				'url("https://example.com/fonts/test-font.woff2")',
				expect.any(Object)
			)
			const face = vi.mocked(document.fonts.add).mock.calls[0][0]
			expect(face.load).toHaveBeenCalledTimes(1)
			expect(document.fonts.add).toHaveBeenLastCalledWith(face)
			expect(document.fonts.add).toHaveBeenCalledTimes(2)
		})

		it('should handle font loading errors gracefully', async () => {
			const font = createMockFont()
			const error = new Error('Font load failed')

			;(global.FontFace as Mock).mockImplementationOnce(function () {
				return {
					family: font.family,
					load: vi.fn(() => Promise.reject(error)),
				}
			})

			const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

			await fontManager.ensureFontIsLoaded(font)

			expect(consoleSpy).toHaveBeenCalledWith(error)
			consoleSpy.mockRestore()
		})

		it('should return same promise for concurrent requests', async () => {
			const font = createMockFont()

			const promise1 = fontManager.ensureFontIsLoaded(font)
			const promise2 = fontManager.ensureFontIsLoaded(font)

			expect(promise1).toBe(promise2)
			await Promise.all([promise1, promise2])
		})
	})

	describe('requestFonts', () => {
		it('loads each queued font after the microtask runs', async () => {
			const load = vi.spyOn(fontManager, 'ensureFontIsLoaded').mockResolvedValue(undefined)
			try {
				const first = createMockFont({ family: 'First' })
				const second = createMockFont({ family: 'Second' })
				fontManager.requestFonts([first, second])
				expect(load).not.toHaveBeenCalled()
				await Promise.resolve()
				expect(load.mock.calls).toEqual([[first], [second]])
			} finally {
				load.mockRestore()
			}
		})

		it('coalesces repeated requests for the same font', async () => {
			const load = vi.spyOn(fontManager, 'ensureFontIsLoaded').mockResolvedValue(undefined)
			try {
				const font = createMockFont()
				fontManager.requestFonts([font])
				fontManager.requestFonts([font])
				expect(queueMicrotask).toHaveBeenCalledTimes(1)
				await Promise.resolve()
				expect(load.mock.calls).toEqual([[font]])
			} finally {
				load.mockRestore()
			}
		})

		it('skips queued fonts if the editor is disposed before the microtask', async () => {
			const load = vi.spyOn(fontManager, 'ensureFontIsLoaded').mockResolvedValue(undefined)
			try {
				fontManager.requestFonts([createMockFont()])
				editor.isDisposed = true
				await Promise.resolve()
				expect(load).not.toHaveBeenCalled()
			} finally {
				load.mockRestore()
			}
		})
	})

	describe('toEmbeddedCssDeclaration', () => {
		it('embeds the resolved font as a data URL with its descriptors', async () => {
			const convert = vi
				.spyOn(FileHelpers, 'urlToDataUrl')
				.mockResolvedValue('data:font/woff2;base64,AA==')
			try {
				const css = await fontManager.toEmbeddedCssDeclaration(
					createMockFont({ weight: 'bold', style: 'italic' })
				)
				expect(convert).toHaveBeenCalledWith('https://example.com/fonts/test-font.woff2')
				expect(css).toBe(`@font-face {
  font-family: "Test Font";
  font-style: italic;
  font-weight: bold;
  src: url("data:font/woff2;base64,AA==");
}`)
			} finally {
				convert.mockRestore()
			}
		})

		it('embeds size-adjust, so a scaled face exports at the size it renders', async () => {
			const convert = vi
				.spyOn(FileHelpers, 'urlToDataUrl')
				.mockResolvedValue('data:font/woff2;base64,AA==')
			try {
				const css = await fontManager.toEmbeddedCssDeclaration(
					createMockFont({ style: 'italic', sizeAdjust: '80.5%' })
				)
				expect(css).toContain('  size-adjust: 80.5%;')
			} finally {
				convert.mockRestore()
			}
		})
	})

	describe('error handling and edge cases', () => {
		it('rejects when a listed page shape can no longer be resolved', async () => {
			const shapeId = createShapeId('test')
			editor.getCurrentPageShapeIds.mockReturnValue(new Set([shapeId]))
			editor.getShape.mockReturnValue(undefined)

			await expect(fontManager.loadRequiredFontsForCurrentPage()).rejects.toThrow()
			expect(editor.getShape).toHaveBeenCalledWith(shapeId)
		})

		it('should handle fonts with minimal properties', async () => {
			const minimalFont: TLFontFace = {
				family: 'Minimal Font',
				src: { url: 'minimal.woff2' },
			}

			await fontManager.ensureFontIsLoaded(minimalFont)
			expect(global.FontFace).toHaveBeenCalledWith(
				'Minimal Font',
				'url("minimal.woff2")',
				expect.any(Object)
			)
			expect(vi.mocked(document.fonts.add).mock.calls[0][0].load).toHaveBeenCalledTimes(1)
			expect(document.fonts.add).toHaveBeenCalledTimes(2)
		})
	})

	describe('findOrCreateFontFace caching', () => {
		it('reuses a font face across manager instances instead of recreating it on remount', async () => {
			const font = createMockFont()
			await fontManager.ensureFontIsLoaded(font)
			expect(global.FontFace).toHaveBeenCalledTimes(1)

			// A fresh manager on the same document simulates an editor remount.
			const remounted = new FontManager(editor, mockAssetUrls)
			await remounted.ensureFontIsLoaded(font)

			// The per-document cache lets the second manager reuse the existing face
			// rather than re-scanning document.fonts and creating a new one.
			expect(global.FontFace).toHaveBeenCalledTimes(1)
		})

		it('creates separate font faces for fonts with different descriptors', async () => {
			await fontManager.ensureFontIsLoaded(createMockFont({ weight: 'normal' }))
			await fontManager.ensureFontIsLoaded(createMockFont({ weight: 'bold' }))
			expect(global.FontFace).toHaveBeenCalledTimes(2)
		})

		it('loads a face with its size-adjust, apart from the same face unadjusted', async () => {
			await fontManager.ensureFontIsLoaded(createMockFont())
			await fontManager.ensureFontIsLoaded(createMockFont({ sizeAdjust: '80.5%' }))
			expect(global.FontFace).toHaveBeenCalledTimes(2)
			expect(global.FontFace).toHaveBeenLastCalledWith(
				'Test Font',
				expect.any(String),
				expect.objectContaining({ sizeAdjust: '80.5%' })
			)
		})
	})
})
