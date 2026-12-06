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
