import {
	SafeId,
	SvgExportContext,
	SvgExportContextProvider,
	createShapeId,
	getSvgExportPlan,
	renderShapesForSvgExport,
} from '@tldraw/editor'
import { renderToStaticMarkup } from 'react-dom/server'
import { vi } from 'vitest'
import { TestEditor } from './TestEditor'

vi.useRealTimers()

const ids = {
	a: createShapeId('a'),
	b: createShapeId('b'),
}

let editor: TestEditor

beforeEach(() => {
	editor = new TestEditor()
	editor.createShapes([
		{ id: ids.a, type: 'geo', x: 0, y: 0, props: { w: 100, h: 100 } },
		{ id: ids.b, type: 'geo', x: 200, y: 0, props: { w: 100, h: 50 } },
	])
})

function contextFor(colorMode: 'light' | 'dark'): SvgExportContext {
	return {
		isDarkMode: colorMode === 'dark',
		colorMode,
		scale: 1,
		pixelRatio: null,
		addExportDef: () => {},
		waitUntil: () => {},
		resolveAssetUrl: async () => null,
	}
}

describe('getSvgExportPlan', () => {
	it('plans the bounds of the shapes, with padding', () => {
		const plan = getSvgExportPlan(editor, [ids.a, ids.b], { padding: 0 })!
		expect(plan.bbox.toJson()).toMatchObject({ x: 0, y: 0, w: 300, h: 100 })
		expect(plan.renderingShapes.map((s) => s.id).sort()).toEqual([ids.a, ids.b].sort())
	})

	it('returns undefined when there is nothing to export', () => {
		expect(getSvgExportPlan(editor, [])).toBeUndefined()
	})
})

describe('renderShapesForSvgExport', () => {
	it('renders to a string without mounting anything', async () => {
		const plan = getSvgExportPlan(editor, [ids.a, ids.b], { padding: 0 })!
		const context = contextFor(plan.colorMode)
		const { elements } = await renderShapesForSvgExport(editor, plan, {
			context,
			idPrefix: 'export' as SafeId,
		})
		expect(elements).toHaveLength(2)

		const markup = renderToStaticMarkup(
			<SvgExportContextProvider editor={editor} context={context}>
				<svg>{elements}</svg>
			</SvgExportContextProvider>
		)
		expect(markup.match(/<g transform=/g)).toHaveLength(2)
	})

	it('draws a shape with renderShape in place of its toSvg', async () => {
		const plan = getSvgExportPlan(editor, [ids.a, ids.b], { padding: 0 })!
		const context = contextFor(plan.colorMode)
		const { elements } = await renderShapesForSvgExport(editor, plan, {
			context,
			idPrefix: 'export' as SafeId,
			renderShape: (shape) =>
				shape.id === ids.a ? { foreground: <rect data-testid="custom" /> } : undefined,
		})

		const markup = renderToStaticMarkup(
			<SvgExportContextProvider editor={editor} context={context}>
				<svg>{elements}</svg>
			</SvgExportContextProvider>
		)
		expect(markup.match(/data-testid="custom"/g)).toHaveLength(1)
		expect(markup.match(/<g transform=/g)).toHaveLength(2)
	})
})
