import { act, waitFor } from '@testing-library/react'
import { Box, createShapeId } from '@tldraw/editor'
import { Tldraw } from '../lib/Tldraw'
import { renderTldrawComponentWithEditor } from './testutils/renderTldrawComponent'

const cameraMovingTimeoutMs = 10_000

async function setup() {
	const { editor, rendered } = await renderTldrawComponentWithEditor(
		(onMount) => <Tldraw hideUi onMount={onMount} options={{ cameraMovingTimeoutMs }} />,
		{ waitForPatterns: false }
	)
	act(() => {
		editor.updateViewportScreenBounds(new Box(0, 0, 800, 600))
		editor.setCamera({ x: 0, y: 0, z: 1 })
		editor.emit('tick', cameraMovingTimeoutMs)
	})
	const id = createShapeId()
	const display = () =>
		rendered.container.querySelector<HTMLElement>(`[data-shape-id="${id}"]`)!.style.display
	const layer = rendered.container.querySelector('.tl-shapes')!
	return { editor, id, display, layer }
}

it('buffers the canvas while panning without changing editor visibility', async () => {
	const { editor, id, display, layer } = await setup()
	act(() => {
		editor.createShape({ id, type: 'geo', x: 850, y: 100 })
	})
	await waitFor(() => expect(display()).toBe('none'))

	act(() => {
		editor.setCamera({ x: -10, y: 0 })
	})
	expect(layer.hasAttribute('data-camera-moving')).toBe(true)
	expect(editor.getCulledShapes().has(id)).toBe(true)
	expect(display()).toBe('block')

	act(() => {
		editor.setCamera({ x: 60, y: 0 })
	})
	expect(display()).toBe('block')
	act(() => {
		editor.emit('tick', cameraMovingTimeoutMs)
	})
	expect(display()).toBe('none')
	expect(layer.hasAttribute('data-camera-moving')).toBe(false)
})

it('refreshes the buffer on camera jumps, zoom and shape changes', async () => {
	const { editor, id, display } = await setup()
	act(() => {
		editor.setCamera({ x: -10, y: 0, z: 1 })
		editor.setCamera({ x: 0, y: 0, z: 2 })
	})
	act(() => {
		editor.createShape({ id, type: 'geo', x: 425, y: 100 })
	})
	await waitFor(() => expect(display()).toBe('block'))
	act(() => {
		editor.updateShape({ id, type: 'geo', x: 475 })
	})
	expect(display()).toBe('none')
	act(() => {
		editor.setCamera({ x: -470, y: 0, z: 2 })
	})
	expect(display()).toBe('block')
	act(() => {
		editor.setCamera({ x: 0, y: 0, z: 2 })
	})
	expect(display()).toBe('none')
	act(() => {
		editor.select(id)
	})
	expect(display()).toBe('block')
})
