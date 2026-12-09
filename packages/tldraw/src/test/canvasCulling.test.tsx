import { act, waitFor } from '@testing-library/react'
import { Box, createShapeId, featureFlags } from '@tldraw/editor'
import { Tldraw } from '../lib/Tldraw'
import { renderTldrawComponentWithEditor } from './testutils/renderTldrawComponent'

const cameraMovingTimeoutMs = 10_000

beforeEach(() => {
	featureFlags.nativeScrollPan.set(true)
	return () => featureFlags.nativeScrollPan.reset()
})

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
	return { editor, id, display }
}

it('buffers the canvas while panning without changing editor visibility', async () => {
	const { editor, id, display } = await setup()
	act(() => {
		editor.createShape({ id, type: 'geo', x: 850, y: 100 })
	})
	await waitFor(() => expect(display()).toBe('none'))

	act(() => {
		editor.setCamera({ x: -10, y: 0 })
	})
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

it('uses exact culling when native pan is turned off mid-gesture', async () => {
	const { editor, id, display } = await setup()
	act(() => {
		editor.createShape({ id, type: 'geo', x: 850, y: 100 })
		editor.setCamera({ x: -10, y: 0 })
	})
	await waitFor(() => expect(display()).toBe('block'))
	act(() => {
		featureFlags.nativeScrollPan.set(false)
	})
	expect(display()).toBe('none')
})
