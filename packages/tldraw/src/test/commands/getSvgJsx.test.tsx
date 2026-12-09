import { act, render } from '@testing-library/react'
import { TLAssetId, TLSvgJsxOptions, createShapeId, useDelaySvgExport } from '@tldraw/editor'
import { renderToStaticMarkup } from 'react-dom/server'
import { vi } from 'vitest'
import { TestEditor } from '../TestEditor'

vi.useRealTimers()

const ids = {
	a: createShapeId('a'),
	b: createShapeId('b'),
	frame: createShapeId('frame'),
	child: createShapeId('child'),
}

let editor: TestEditor

beforeEach(() => {
	editor = new TestEditor()
	editor.createShapes([
		{ id: ids.a, type: 'geo', x: 0, y: 0, props: { w: 100, h: 100 } },
		{ id: ids.b, type: 'geo', x: 200, y: 0, props: { w: 100, h: 50 } },
	])
})

async function getSvg(shapeIds = [ids.a, ids.b], opts: TLSvgJsxOptions = {}) {
	const result = (await editor.getSvgJsx(shapeIds, { padding: 0, ...opts }))!
	const markup = renderToStaticMarkup(result.jsx)
	const svg = new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement
	return { ...result, svg }
}

describe('getSvgJsx', () => {
	it('returns undefined when there is nothing to export', async () => {
		editor.deleteShapes([ids.a, ids.b])
		expect(await editor.getSvgJsx([])).toBeUndefined()
	})

	it('exports the whole page when given no shapes', async () => {
		const { svg } = await getSvg([])
		expect(svg.querySelectorAll(':scope > g')).toHaveLength(2)
	})

	it('has the same root attributes as getSvgString', async () => {
		const opts = { padding: 0, scale: 2, darkMode: true, background: true }
		const { svg, width, height } = await getSvg([ids.a, ids.b], opts)
		const expected = new DOMParser().parseFromString(
			(await editor.getSvgString([ids.a, ids.b], opts))!.svg,
			'image/svg+xml'
		).documentElement

		// mounting turns the background's hsl() into rgb(), so compare the parsed color
		const attributes = (el: HTMLElement) => ({
			...Object.fromEntries(Array.from(el.attributes, (a) => [a.name, a.value])),
			style: el.style.backgroundColor,
		})
		expect(attributes(svg)).toEqual(attributes(expected))
		expect({ width, height }).toEqual({ width: 600, height: 200 })
	})

	it('includes the defs that shapes add', async () => {
		editor.updateShape({ id: ids.a, type: 'geo', props: { fill: 'pattern' } })
		const { svg } = await getSvg()
		expect(svg.querySelectorAll('defs pattern').length).toBeGreaterThan(0)
	})

	it.each(['getSvgJsx', 'getSvgElement'] as const)(
		'%s keeps shared defs in registration order when the first one resolves last',
		async (method) => {
			const getElement = vi.fn(async () => {
				await Promise.resolve()
				return <pattern className="first" />
			})
			vi.spyOn(editor.getShapeUtil('geo'), 'toSvg').mockImplementation((_shape, context) => {
				context.addExportDef({ key: 'first', getElement })
				context.addExportDef({ key: 'second', getElement: () => <pattern className="second" /> })
				return <rect />
			})

			const { svg } =
				method === 'getSvgJsx' ? await getSvg() : (await editor.getSvgElement([ids.a, ids.b]))!
			expect(getElement).toHaveBeenCalledTimes(1)
			expect(
				Array.from(svg.querySelectorAll('defs pattern'), (el) => el.getAttribute('class'))
			).toEqual(['first', 'second'])
		}
	)

	it('clips shapes to their frame', async () => {
		editor.createShapes([
			{ id: ids.frame, type: 'frame', x: 0, y: 200, props: { w: 100, h: 100 } },
			{ id: ids.child, type: 'geo', parentId: ids.frame, x: 50, y: 50, props: { w: 100, h: 100 } },
		])
		const { svg } = await getSvg([ids.frame])
		const clipPathId = svg.querySelector('defs clipPath')!.id
		expect(svg.querySelector(':scope > g')!.getAttribute('clip-path')).toBe(`url(#${clipPathId})`)
	})

	it('orders both layers by shape index and applies the same transform, opacity and clip', async () => {
		editor.createShapes([
			{ id: ids.frame, type: 'frame', x: 0, y: 200, props: { w: 100, h: 100 } },
			{
				id: ids.child,
				type: 'geo',
				parentId: ids.frame,
				x: 50,
				y: 50,
				opacity: 0.5,
				props: { w: 100, h: 100, scale: 2 },
			},
		])
		const { svg } = await getSvg([ids.frame], {
			renderShape: () => ({ foreground: <rect />, background: <circle /> }),
		})

		const groups = Array.from(svg.querySelectorAll(':scope > g'))
		expect(groups.map((g) => g.firstElementChild?.tagName)).toEqual(['circle', 'rect'])
		const clip = svg.querySelector('defs clipPath')!
		expect(clip.querySelector('path')!.getAttribute('d')).toBe('M-25,-25L25,-25L25,25L-25,25Z')
		for (const group of groups) {
			expect(group.getAttribute('transform')).toBe('matrix(1, 0, 0, 1, 50, 250) scale(2, 2)')
			expect(group.getAttribute('opacity')).toBe('0.5')
			expect(group.getAttribute('clip-path')).toBe(`url(#${clip.id})`)
		}
	})

	it('gives each export its own clip path ids', async () => {
		editor.createShapes([
			{ id: ids.frame, type: 'frame', x: 0, y: 200, props: { w: 100, h: 100 } },
			{ id: ids.child, type: 'geo', parentId: ids.frame, x: 50, y: 50, props: { w: 100, h: 100 } },
		])
		const first = await getSvg([ids.frame])
		const second = await getSvg([ids.frame])
		expect(first.svg.querySelector('clipPath')!.id).not.toBe(
			second.svg.querySelector('clipPath')!.id
		)
	})

	it('draws a shape with renderShape in place of its toSvg', async () => {
		const { svg } = await getSvg([ids.a, ids.b], {
			renderShape: (shape) =>
				shape.id === ids.a ? { foreground: <rect className="custom" /> } : undefined,
		})
		expect(svg.querySelectorAll(':scope > g')).toHaveLength(2)
		expect(svg.querySelectorAll('g > .custom')).toHaveLength(1)
	})

	it('waits for work that shapes pass to waitUntil', async () => {
		let isFinished = false
		await getSvg([ids.a], {
			renderShape: (_shape, context) => {
				context.waitUntil(
					new Promise<void>((resolve) => setTimeout(resolve, 20)).then(() => {
						isFinished = true
					})
				)
				return undefined
			},
		})
		expect(isFinished).toBe(true)
	})

	it('passes resolveAssetUrl to shapes', async () => {
		const resolveAssetUrl = vi.fn(async () => 'https://example.com/image.png')
		let url: string | null = null
		await getSvg([ids.a], {
			resolveAssetUrl,
			renderShape: async (_shape, context) => {
				url = await context.resolveAssetUrl('asset:test' as TLAssetId, 100)
				return undefined
			},
		})
		expect(url).toBe('https://example.com/image.png')
		expect(resolveAssetUrl).toHaveBeenCalledWith('asset:test', 100)
	})

	it('rejects when a shape fails to render', async () => {
		await expect(
			editor.getSvgJsx([ids.a], {
				renderShape: () => {
					throw new Error('nope')
				},
			})
		).rejects.toThrow('nope')
	})

	it('can be mounted when its components delay the export', async () => {
		function Delays() {
			useDelaySvgExport()
			return <rect className="delays" />
		}
		const result = await editor.getSvgJsx([ids.a], {
			renderShape: () => ({ foreground: <Delays /> }),
		})
		const { container } = await act(async () => render(result!.jsx))
		expect(container.querySelectorAll('.delays')).toHaveLength(1)
	})
})
