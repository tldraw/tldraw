import { vi } from 'vitest'
import { Editor } from '../../Editor'
import { TextManager, TLMeasureTextSpanOpts } from './TextManager'

// Create a simple mock DOM environment
function createMockStyle() {
	const properties = new Map<string, string>()

	return {
		setProperty: vi.fn((key: string, value: string) => {
			properties.set(key, value)
		}),
		getPropertyValue: vi.fn((key: string) => properties.get(key) ?? ''),
		removeProperty: vi.fn((key: string) => {
			const previous = properties.get(key) ?? ''
			properties.delete(key)
			return previous
		}),
	}
}

const mockElement = {
	classList: { add: vi.fn() },
	tabIndex: -1,
	cloneNode: vi.fn(),
	innerHTML: '',
	textContent: '',
	setAttribute: vi.fn(),
	style: createMockStyle(),
	scrollWidth: 100,
	getBoundingClientRect: vi.fn(() => ({
		width: 100,
		height: 20,
		left: 0,
		top: 0,
		right: 100,
		bottom: 20,
	})),
	remove: vi.fn(),
	insertAdjacentElement: vi.fn(),
	childNodes: [],
}

// Mock document.createElement to return our mock element
const mockCreateElement = vi.fn(() => {
	const element = { ...mockElement }
	element.style = createMockStyle()
	element.cloneNode = vi.fn(() => ({ ...element }))

	// Make textContent and innerHTML reactive like real DOM elements
	let _textContent = ''
	let _innerHTML = ''

	Object.defineProperty(element, 'textContent', {
		get: () => _textContent,
		set: (value) => {
			_textContent = value || ''
			// When textContent is set, innerHTML should be the escaped version
			_innerHTML = _textContent
		},
	})

	Object.defineProperty(element, 'innerHTML', {
		get: () => _innerHTML,
		set: (value) => {
			_innerHTML = value || ''
			_textContent = _innerHTML // Simple approximation
		},
	})

	return element
})

// Mock editor
const mockDocument = {
	createElement: mockCreateElement,
}
const mockEditor = {
	getContainer: vi.fn(() => ({
		appendChild: vi.fn(),
	})),
	getContainerDocument: vi.fn(() => mockDocument),
} as unknown as Editor

global.Range = vi.fn(function () {
	return {
		setStart: vi.fn(),
		setEnd: vi.fn(),
		getClientRects: vi.fn(() => [
			{
				width: 10,
				height: 16,
				left: 0,
				top: 0,
				right: 10,
				bottom: 16,
			},
		]),
	}
}) as any

describe('TextManager', () => {
	let textManager: TextManager

	beforeEach(() => {
		vi.clearAllMocks()
		textManager = new TextManager(mockEditor)
	})

	afterEach(() => {
		textManager.dispose()
		vi.restoreAllMocks()
	})

	describe('measureText', () => {
		const defaultOpts = {
			fontStyle: 'normal',
			fontWeight: '400',
			fontFamily: 'Arial',
			fontSize: 16,
			lineHeight: 1.2,
			maxWidth: 200,
			minWidth: null,
			padding: '0px',
		}

		it('forwards plain text and options unchanged to measureHtml', () => {
			const spy = vi.spyOn(textManager, 'measureHtml')
			textManager.measureText('Hello World', defaultOpts)
			expect(spy).toHaveBeenCalledWith('Hello World', defaultOpts)
		})

		it('should normalize line breaks', () => {
			const spy = vi.spyOn(textManager, 'measureHtml')
			textManager.measureText('Hello\nWorld\r\nTest', defaultOpts)
			expect(spy).toHaveBeenCalledWith('Hello\nWorld\nTest', defaultOpts)
		})

		it('reports the measured dimensions and enabled scroll width for empty text', () => {
			expect(textManager.measureText('', { ...defaultOpts, measureScrollWidth: true })).toEqual({
				x: 0,
				y: 0,
				w: 100,
				h: 20,
				scrollWidth: 100,
			})
		})
	})

	describe('measureHtml', () => {
		function checkStyles(
			opts: Parameters<TextManager['measureHtml']>[1],
			expected: Record<string, string>
		) {
			const element = mockCreateElement.mock.results[0].value as typeof mockElement
			const readStyles = () =>
				Object.fromEntries(
					Object.keys(expected).map((key) => [key, element.style.getPropertyValue(key)])
				)
			const before = readStyles()
			let during: Record<string, string> | undefined
			const measure = element.getBoundingClientRect.getMockImplementation()!
			element.getBoundingClientRect.mockImplementationOnce(() => {
				during = readStyles()
				return measure()
			})
			textManager.measureHtml('Test', opts)
			expect(during).toEqual(expected)
			expect(readStyles()).toEqual(before)
		}

		const defaultOpts = {
			fontStyle: 'normal',
			fontWeight: '400',
			fontFamily: 'Arial',
			fontSize: 16,
			lineHeight: 1.2,
			maxWidth: 200,
			minWidth: null,
			padding: '0px',
		}

		it('returns the measured dimensions and omits scroll width by default', () => {
			expect(textManager.measureHtml('<span>Test</span>', defaultOpts)).toEqual({
				x: 0,
				y: 0,
				w: 100,
				h: 20,
				scrollWidth: 0,
			})
		})

		it('removes an existing max width only during unconstrained measurement', () => {
			const element = mockCreateElement.mock.results[0].value as typeof mockElement
			element.style.setProperty('max-width', '300px')
			checkStyles({ ...defaultOpts, maxWidth: null }, { 'max-width': '' })
		})

		it('disables word breaking only during measurement', () => {
			checkStyles(
				{ ...defaultOpts, disableOverflowWrapBreaking: true },
				{ 'overflow-wrap': 'normal', 'max-width': '200px' }
			)
		})

		it('applies and restores custom HTML styles', () => {
			const otherStyles = { 'text-decoration': 'underline', color: 'red' }
			checkStyles({ ...defaultOpts, otherStyles }, { 'text-decoration': 'underline', color: 'red' })
		})
	})

	describe('measureElementTextNodeSpans', () => {
		it('should handle elements with text nodes', () => {
			const mockTextNode = {
				nodeType: 3, // TEXT_NODE
				textContent: 'Hello',
			}

			const mockElementWithText = {
				childNodes: [mockTextNode],
				getBoundingClientRect: () => ({ left: 4, top: 7 }),
			}

			const result = textManager.measureElementTextNodeSpans(mockElementWithText as any)

			expect(result).toEqual({
				spans: [{ text: 'Hello', box: { x: -4, y: -7, w: 10, h: 16 } }],
				didTruncate: false,
			})
		})

		it('should handle empty elements', () => {
			const mockEmptyElement = {
				childNodes: [],
				getBoundingClientRect: () => ({ left: 0, top: 0 }),
			}

			const result = textManager.measureElementTextNodeSpans(mockEmptyElement as any)

			expect(result.didTruncate).toBe(false)
			expect(result.spans).toHaveLength(0)
		})

		it('should skip characters that produce no layout rectangles', () => {
			const RangeMock = global.Range as unknown as ReturnType<typeof vi.fn>
			RangeMock.mockImplementationOnce(function () {
				return {
					setStart: vi.fn(),
					setEnd: vi.fn(),
					// simulate a browser returning no rects for a measured character,
					// which previously crashed with "Cannot read properties of
					// undefined (reading 'top')". See issue #9112.
					getClientRects: vi.fn(() => []),
				}
			})

			const mockTextNode = {
				nodeType: 3, // TEXT_NODE
				textContent: 'Hello',
			}

			const mockElementWithText = {
				childNodes: [mockTextNode],
				getBoundingClientRect: () => ({ left: 0, top: 0 }),
			}

			let result
			expect(() => {
				result = textManager.measureElementTextNodeSpans(mockElementWithText as any)
			}).not.toThrow()

			expect(result!.spans).toHaveLength(0)
			expect(result!.didTruncate).toBe(false)
		})

		it('should measure grapheme clusters as a single unit', () => {
			const startOffsets: number[] = []
			const RangeMock = global.Range as unknown as ReturnType<typeof vi.fn>
			RangeMock.mockImplementationOnce(function () {
				return {
					setStart: vi.fn((_node: any, offset: number) => startOffsets.push(offset)),
					setEnd: vi.fn(),
					getClientRects: vi.fn(() => [
						{ width: 10, height: 16, left: 0, top: 0, right: 10, bottom: 16 },
					]),
				}
			})

			// 👨‍👩‍👧 is 5 code points (8 UTF-16 units) joined by zero-width joiners
			const family = '\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}'
			const mockTextNode = { nodeType: 3, textContent: `a${family}b` }
			const mockElementWithText = {
				childNodes: [mockTextNode],
				getBoundingClientRect: () => ({ left: 0, top: 0 }),
			}

			const result = textManager.measureElementTextNodeSpans(mockElementWithText as any)

			// the emoji is measured as one grapheme, so the index jumps over all 8 units
			expect(startOffsets).toEqual([0, 1, 9])
			// and its code points are kept together in the span text
			expect(result.spans[0].text).toBe(`a${family}b`)
		})

		it('should measure each text node with its own offsets', () => {
			const starts: [unknown, number][] = []
			const RangeMock = global.Range as unknown as ReturnType<typeof vi.fn>
			RangeMock.mockImplementationOnce(function () {
				return {
					setStart: vi.fn((node: unknown, offset: number) => starts.push([node, offset])),
					setEnd: vi.fn(),
					getClientRects: vi.fn(() => [
						{ width: 10, height: 16, left: 0, top: 0, right: 10, bottom: 16 },
					]),
				}
			})

			const first = { nodeType: 3, textContent: 'ab' }
			const second = { nodeType: 3, textContent: 'cd' }
			const mockElementWithText = {
				childNodes: [first, { nodeType: 1 }, second],
				getBoundingClientRect: () => ({ left: 0, top: 0 }),
			}

			textManager.measureElementTextNodeSpans(mockElementWithText as any)

			// the range must be placed in the node being measured, not the first one
			expect(starts).toEqual([
				[first, 0],
				[first, 1],
				[second, 0],
				[second, 1],
			])
		})

		it('should stop measuring later text nodes once the first line is truncated', () => {
			const starts: [unknown, number][] = []
			let current: { textContent: string } | null = null
			const RangeMock = global.Range as unknown as ReturnType<typeof vi.fn>
			RangeMock.mockImplementationOnce(function () {
				return {
					setStart: vi.fn((node: { textContent: string }, offset: number) => {
						current = node
						starts.push([node, offset])
					}),
					setEnd: vi.fn(),
					// the second node sits on a new line
					getClientRects: vi.fn(() => {
						const top = current?.textContent === 'cd' ? 16 : 0
						return [{ width: 10, height: 16, left: 0, top, right: 10, bottom: top + 16 }]
					}),
				}
			})

			const first = { nodeType: 3, textContent: 'ab' }
			const second = { nodeType: 3, textContent: 'cd' }
			const third = { nodeType: 3, textContent: 'ef' }
			const mockElementWithText = {
				childNodes: [first, second, third],
				getBoundingClientRect: () => ({ left: 0, top: 0 }),
			}

			const result = textManager.measureElementTextNodeSpans(mockElementWithText as any, {
				shouldTruncateToFirstLine: true,
			})

			expect(result).toEqual({
				spans: [{ box: { x: 0, y: 0, w: 10, h: 16 }, text: 'ab' }],
				didTruncate: true,
			})
			// the third node must never be measured
			expect(starts).toEqual([
				[first, 0],
				[first, 1],
				[second, 0],
			])
		})
	})

	describe('measureTextSpans', () => {
		const defaultOpts: TLMeasureTextSpanOpts = {
			overflow: 'wrap',
			width: 200,
			height: 100,
			padding: 10,
			fontSize: 16,
			fontWeight: '400',
			fontFamily: 'Arial',
			fontStyle: 'normal',
			lineHeight: 1.2,
			textAlign: 'start',
		}

		it('should return empty array for empty text', () => {
			const result = textManager.measureTextSpans('', defaultOpts)
			expect(result).toEqual([])
		})

		it('should return array of text spans for non-empty text', () => {
			// Mock measureElementTextNodeSpans to return some spans
			vi.spyOn(textManager, 'measureElementTextNodeSpans').mockReturnValue({
				spans: [
					{
						text: 'Hello World',
						box: { x: 0, y: 0, w: 100, h: 16 },
					},
				],
				didTruncate: false,
			})

			const result = textManager.measureTextSpans('Hello World', defaultOpts)

			expect(result).toEqual([{ text: 'Hello World', box: { x: 0, y: 0, w: 100, h: 16 } }])
		})

		it('preserves spans on later lines when wrapping', () => {
			const measure = vi.spyOn(textManager, 'measureElementTextNodeSpans').mockReturnValue({
				spans: [
					{ text: 'Hello', box: { x: 0, y: 0, w: 50, h: 16 } },
					{ text: 'World', box: { x: 0, y: 16, w: 50, h: 16 } },
				],
				didTruncate: false,
			})
			const result = textManager.measureTextSpans('Hello World', {
				...defaultOpts,
				overflow: 'wrap',
			})
			expect(measure).toHaveBeenCalledWith(expect.anything(), { shouldTruncateToFirstLine: false })
			expect(result).toEqual([
				{ text: 'Hello', box: { x: 0, y: 0, w: 50, h: 16 } },
				{ text: 'World', box: { x: 0, y: 16, w: 50, h: 16 } },
			])
		})

		it('should handle truncate-ellipsis overflow', () => {
			// Mock the calls for ellipsis handling
			vi.spyOn(textManager, 'measureElementTextNodeSpans')
				.mockReturnValueOnce({
					spans: [
						{
							text: 'Hello Wo',
							box: { x: 0, y: 0, w: 80, h: 16 },
						},
					],
					didTruncate: true,
				})
				.mockReturnValueOnce({
					spans: [
						{
							text: '…',
							box: { x: 0, y: 0, w: 10, h: 16 },
						},
					],
					didTruncate: false,
				})
				.mockReturnValueOnce({
					spans: [
						{
							text: 'Hello W',
							box: { x: 0, y: 0, w: 70, h: 16 },
						},
					],
					didTruncate: false,
				})

			const opts = { ...defaultOpts, overflow: 'truncate-ellipsis' as const }
			const result = textManager.measureTextSpans('Hello World', opts)

			expect(result).toEqual([
				{ text: 'Hello W', box: { x: 0, y: 0, w: 70, h: 16 } },
				{ text: '…', box: { x: 70, y: 0, w: 10, h: 16 } },
			])
		})

		it('should not throw when the truncated remeasure yields no spans', () => {
			// The text truncates on the first pass, but once we narrow the width
			// to make room for the ellipsis, nothing measurable remains (e.g. the
			// measurement element can't be laid out). This must not crash.
			vi.spyOn(textManager, 'measureElementTextNodeSpans')
				.mockReturnValueOnce({
					spans: [{ text: 'Hello Wo', box: { x: 0, y: 0, w: 80, h: 16 } }],
					didTruncate: true,
				})
				.mockReturnValueOnce({
					spans: [{ text: '…', box: { x: 0, y: 0, w: 10, h: 16 } }],
					didTruncate: false,
				})
				.mockReturnValueOnce({
					spans: [],
					didTruncate: false,
				})

			const opts = { ...defaultOpts, overflow: 'truncate-ellipsis' as const }
			let result: ReturnType<typeof textManager.measureTextSpans> | undefined
			expect(() => (result = textManager.measureTextSpans('Hello World', opts))).not.toThrow()
			expect(result).toEqual([])
		})

		it('should not throw when the ellipsis itself cannot be measured', () => {
			// If measuring the ellipsis returns no spans, fall back to a zero width
			// rather than dereferencing a missing span.
			vi.spyOn(textManager, 'measureElementTextNodeSpans')
				.mockReturnValueOnce({
					spans: [{ text: 'Hello Wo', box: { x: 0, y: 0, w: 80, h: 16 } }],
					didTruncate: true,
				})
				.mockReturnValueOnce({ spans: [], didTruncate: false })
				.mockReturnValueOnce({
					spans: [{ text: 'Hello Wo', box: { x: 0, y: 0, w: 80, h: 16 } }],
					didTruncate: false,
				})

			const opts = { ...defaultOpts, overflow: 'truncate-ellipsis' as const }
			expect(textManager.measureTextSpans('Hello World', opts)).toEqual([
				{ text: 'Hello Wo', box: { x: 0, y: 0, w: 80, h: 16 } },
				{ text: '…', box: { x: 80, y: 0, w: 0, h: 16 } },
			])
		})

		it('clips to the first line without appending an ellipsis', () => {
			const measure = vi.spyOn(textManager, 'measureElementTextNodeSpans').mockReturnValue({
				spans: [{ text: 'Hello Wo', box: { x: 0, y: 0, w: 80, h: 16 } }],
				didTruncate: true,
			})
			const result = textManager.measureTextSpans('Hello World', {
				...defaultOpts,
				overflow: 'truncate-clip',
			})
			expect(measure).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
				shouldTruncateToFirstLine: true,
			})
			expect(result).toEqual([{ text: 'Hello Wo', box: { x: 0, y: 0, w: 80, h: 16 } }])
		})

		function checkSpanStyles(
			opts: Partial<TLMeasureTextSpanOpts>,
			expected: Record<string, string>
		) {
			const element = mockCreateElement.mock.results[0].value as typeof mockElement
			const keys = Object.keys(expected)
			const readStyles = (style: Pick<CSSStyleDeclaration, 'getPropertyValue'>) =>
				Object.fromEntries(keys.map((key) => [key, style.getPropertyValue(key)]))
			const before = readStyles(element.style)
			let during: Record<string, string> | undefined
			vi.spyOn(textManager, 'measureElementTextNodeSpans').mockImplementation((el) => {
				during = readStyles(el.style)
				return { spans: [], didTruncate: false }
			})
			textManager.measureTextSpans('Test', { ...defaultOpts, ...opts })
			expect(during).toEqual(expected)
			expect(readStyles(element.style)).toEqual(before)
		}
		it.each([
			['start', 'left'],
			['middle', 'center'],
			['end', 'right'],
		] as const)('measures %s text with %s alignment and restores it', (textAlign, css) => {
			checkSpanStyles({ textAlign }, { 'text-align': css })
		})

		it('applies font descriptors and line height only while measuring spans', () => {
			checkSpanStyles(
				{
					fontSize: 18,
					fontFamily: 'Times',
					fontStyle: 'italic',
					fontWeight: 'bold',
					lineHeight: 1.5,
				},
				{
					'font-family': 'Times',
					'font-style': 'italic',
					'font-weight': 'bold',
					'font-size': '18px',
					'line-height': '27px',
				}
			)
		})

		it('applies and restores extra span styles', () => {
			checkSpanStyles(
				{ otherStyles: { 'text-shadow': '1px 1px 1px black', 'letter-spacing': '1px' } },
				{ 'text-shadow': '1px 1px 1px black', 'letter-spacing': '1px' }
			)
		})
	})
})
