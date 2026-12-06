import { act } from '@testing-library/react'
import { Box, TLShapeId, createShapeId } from '@tldraw/editor'
import { Tldraw } from '../lib/Tldraw'
import { renderTldrawComponentWithEditor } from './testutils/renderTldrawComponent'

it('updates mounted containers across camera jumps, selection changes and remounts', async () => {
	const { editor: canvas, rendered } = await renderTldrawComponentWithEditor(
		(onMount) => <Tldraw onMount={onMount} />,
		{ waitForPatterns: false }
	)
	const a = createShapeId()
	const b = createShapeId()
	const display = (id: TLShapeId) =>
		rendered.container.querySelector<HTMLElement>(`[data-shape-id="${id}"]`)!.style.display
	act(() => {
		canvas.updateViewportScreenBounds(new Box(0, 0, 800, 600))
		canvas.setCamera({ x: 0, y: 0, z: 1 })
		canvas.createShapes([
			{ id: a, type: 'geo' },
			{ id: b, type: 'geo', x: 5000 },
		])
	})
	expect([display(a), display(b)]).toEqual(['block', 'none'])
	const wrapper = () => rendered.container.querySelector(`[data-shape-id="${a}"]`)
	const original = wrapper()
	act(() => {
		canvas.updateShape({ id: a, type: 'geo', props: { fill: 'solid' } })
	})
	expect(wrapper()).toBe(original)
	expect(original?.getAttribute('data-shape-is-filled')).toBe('true')
	act(() => {
		canvas.setCamera({ x: -5000, y: 0, z: 1 })
	})
	expect([display(a), display(b)]).toEqual(['none', 'block'])
	act(() => {
		canvas.select(a)
	})
	expect(display(a)).toBe('block')
	act(() => {
		canvas.selectNone().deleteShapes([b])
	})
	expect(display(a)).toBe('none')
	act(() => {
		canvas.createShape({ id: b, type: 'geo' })
	})
	expect(display(b)).toBe('none')
	act(() => {
		canvas.updateShape({ id: b, type: 'geo', x: 5000 })
	})
	expect(display(b)).toBe('block')
	rendered.unmount()
})

it.each([true, false])(
	'settles zoom styles and culling with debouncedZoom=%s',
	async (debouncedZoom) => {
		const { editor, rendered } = await renderTldrawComponentWithEditor(
			(onMount) => (
				<Tldraw onMount={onMount} options={{ debouncedZoom, debouncedZoomThreshold: 0 }} />
			),
			{ waitForPatterns: false }
		)
		const a = createShapeId()
		const b = createShapeId()
		const display = (id: TLShapeId) =>
			rendered.container.querySelector<HTMLElement>(`[data-shape-id="${id}"]`)!.style.display
		const zoom = () => editor.getContainer().style.getPropertyValue('--tl-zoom')
		act(() => {
			editor.updateViewportScreenBounds(new Box(0, 0, 800, 600))
			editor.setCamera({ x: 0, y: 0, z: 1 })
			editor.createShapes([
				{ id: a, type: 'geo', x: 600 },
				{ id: b, type: 'geo', x: 2000 },
			])
		})
		expect([display(a), display(b), zoom()]).toEqual(['block', 'none', '1'])
		act(() => {
			editor.setCamera({ x: -2000, y: 0, z: 2 })
		})
		expect(editor.getCulledShapes()).toEqual(new Set([a]))
		expect([display(a), display(b), zoom()]).toEqual(
			debouncedZoom ? ['block', 'block', '1'] : ['none', 'block', '2']
		)

		// Passing a shape mid-gesture mustn't keep it visible for the rest of the zoom.
		act(() => {
			editor.setCamera({ x: 0, y: 0, z: 3 })
		})
		expect(display(b)).toBe('none')
		act(() => {
			editor.emit('tick', 16)
			editor.emit('tick', editor.options.cameraMovingTimeoutMs)
		})
		expect([display(a), display(b), zoom()]).toEqual(['none', 'none', '3'])
		rendered.unmount()
	}
)
