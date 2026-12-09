import { Box, TLSvgExportOptions, Vec, createShapeId, getColorValue } from '@tldraw/editor'
import { renderToStaticMarkup } from 'react-dom/server'
import { vi } from 'vitest'
import { FrameShapeUtil } from '../../lib/shapes/frame/FrameShapeUtil'
import { TestEditor } from '../TestEditor'

vi.useRealTimers()

const frame = createShapeId('frame')
const child = createShapeId('child')
let editor: TestEditor

beforeEach(() => {
	editor = new TestEditor({ shapeUtils: [FrameShapeUtil.configure({ showColors: true })] })
	editor.createShape({
		id: frame,
		type: 'frame',
		x: 20,
		y: 30,
		props: { w: 120, h: 80, name: 'Outer title', color: 'red' },
	})
})

afterEach(() => {
	vi.restoreAllMocks()
	editor.dispose()
})

describe.each(['getSvgJsx', 'getSvgElement'] as const)('%s with a single frame', (method) => {
	async function exportFrame(options: TLSvgExportOptions = {}) {
		const result = (await editor[method]([frame], options))!
		expect(result.trimPadding).toBe(0)
		if ('svg' in result) return result.svg
		return new DOMParser().parseFromString(renderToStaticMarkup(result.jsx), 'image/svg+xml')
			.documentElement
	}

	it.each([
		{ padding: 'auto', background: true },
		{ padding: 'auto', background: false },
		{ padding: 24, background: true },
		{ padding: 24, background: false },
	] as const)(
		'omits the frame with padding=$padding and background=$background',
		async ({ padding, background }) => {
			const options = { padding, background, darkMode: true }
			const empty = await exportFrame(options)
			expect(empty.getAttribute('viewBox')).toBe('20 30 120 80')
			expect(empty.querySelectorAll(':scope > g')).toHaveLength(0)
			expect(empty.textContent).not.toContain('Outer title')

			const swatch = document.createElement('div')
			swatch.style.backgroundColor = background
				? getColorValue(editor.getCurrentTheme().colors.dark, 'red', 'frameFill')
				: 'transparent'
			expect(empty.style.backgroundColor).toBe(swatch.style.backgroundColor)

			editor.createShape({
				id: child,
				type: 'geo',
				parentId: frame,
				x: 60,
				y: 40,
				props: { w: 120, h: 80 },
			})
			const filled = await exportFrame(options)
			expect(filled.getAttribute('viewBox')).toBe('20 30 120 80')
			expect(filled.style.backgroundColor).toBe(swatch.style.backgroundColor)
			expect(filled.querySelectorAll(':scope > g')).toHaveLength(1)
			const clip = filled.querySelector('defs clipPath')!
			expect(filled.querySelector(':scope > g')!.getAttribute('clip-path')).toBe(`url(#${clip.id})`)
			expect(clip.querySelector('path')!.getAttribute('d')).toBe('M-60,-40L60,-40L60,40L-60,40Z')

			const explicit = await exportFrame({ ...options, bounds: new Box(10, 15, 60, 50) })
			expect(explicit.getAttribute('viewBox')).toBe(
				padding === 'auto' ? '10 15 60 50' : '-14 -9 108 98'
			)
		}
	)

	it('draws the nested frame and clips it to the rotated outer frame', async () => {
		editor.updateShape({ id: frame, type: 'frame', rotation: Math.PI / 2 })
		editor.createShape({
			id: child,
			type: 'frame',
			parentId: frame,
			x: 60,
			y: 20,
			props: { w: 100, h: 50, name: 'Inner' },
		})

		const svg = await exportFrame()
		expect(svg.getAttribute('viewBox')!.split(' ').map(Number)).toCloselyMatchObject([
			-60, 30, 80, 120,
		])
		const groups = svg.querySelectorAll(':scope > g')
		expect(groups).toHaveLength(1)
		expect(groups[0].querySelector(':scope > rect')!.getAttribute('width')).toBe('100')
		expect(groups[0].getAttribute('transform')).toBe('matrix(0, 1, -1, 0, 0, 90)')
		const clip = svg.querySelector('defs clipPath')!
		expect(groups[0].getAttribute('clip-path')).toBe(`url(#${clip.id})`)
	})

	it('applies a custom frame clip path in child coordinates', async () => {
		vi.spyOn(editor.getShapeUtil('frame'), 'getClipPath').mockReturnValue([
			new Vec(0, 0),
			new Vec(120, 0),
			new Vec(60, 80),
		])
		editor.createShape({ id: child, type: 'geo', parentId: frame, x: 10, y: 20 })
		const svg = await exportFrame()
		expect(svg.querySelector('defs clipPath path')!.getAttribute('d')).toBe(
			'M-10,-20L110,-20L50,60Z'
		)
	})
})
