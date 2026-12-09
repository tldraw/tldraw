import { act, waitFor } from '@testing-library/react'
import { Box, createShapeId, tlenv } from '@tldraw/editor'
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
	return { editor, id, display, layer, rendered }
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

describe('Safari iframe compositing', () => {
	const wasSafari = tlenv.isSafari
	beforeEach(() => {
		tlenv.isSafari = true
	})
	afterEach(() => {
		tlenv.isSafari = wasSafari
	})

	it('groups shapes by paint order without moving iframe or highlight nodes', async () => {
		const { editor, id, layer } = await setup()
		const embed = createShapeId()
		const highlight = createShapeId()
		act(() => {
			editor.createShapes([
				{ id: embed, type: 'embed', props: { url: 'https://example.com' } },
				{ id, type: 'geo' },
				{ id: highlight, type: 'highlight' },
			])
		})
		const geo = await waitFor(() => {
			const shape = layer.querySelector<HTMLElement>(`[data-shape-id="${id}"]`)!
			expect(shape.assignedSlot?.name).toBeTruthy()
			return shape
		})
		const iframe = layer.querySelector('iframe')!
		const [background, foreground] = layer.querySelectorAll<HTMLElement>(
			`[data-shape-id="${highlight}"]`
		)
		expect(background.assignedSlot?.name).toBe('')
		expect(foreground.assignedSlot).toBe(geo.assignedSlot)
		expect(geo.assignedSlot!.parentElement!.style.zIndex).toBe(geo.style.zIndex)

		act(() => {
			editor.sendToBack([id])
		})
		await waitFor(() => expect(geo.assignedSlot?.name).toBe(''))
		expect(foreground.assignedSlot?.name).toBeTruthy()
		expect(layer.querySelector('iframe')).toBe(iframe)
		expect(geo.parentElement).toBe(layer)

		act(() => {
			editor.deleteShape(embed)
		})
		await waitFor(() => expect(foreground.hasAttribute('slot')).toBe(false))
		expect(layer.shadowRoot!.querySelectorAll('slot')).toHaveLength(1)
	})

	it('restores separate groups after a custom canvas component is removed', async () => {
		const { editor, layer, rendered } = await setup()
		act(() => {
			editor.createShapes([
				{ type: 'embed', props: { url: 'https://example.com' } },
				{ type: 'geo' },
				{ type: 'embed', props: { url: 'https://example.org' } },
				{ type: 'geo' },
			])
		})
		const slots = () => layer.shadowRoot?.querySelectorAll<HTMLSlotElement>('slot[name]')
		await waitFor(() => expect(slots()).toHaveLength(2))
		const iframes = Array.from(layer.querySelectorAll('iframe'))
		const options = { cameraMovingTimeoutMs }
		rendered.rerender(<Tldraw hideUi options={options} components={{ OnTheCanvas: () => null }} />)
		await waitFor(() => expect(slots()).toHaveLength(0))
		expect(layer.querySelector('[slot]')).toBeNull()

		rendered.rerender(<Tldraw hideUi options={options} />)
		await waitFor(() => expect(slots()).toHaveLength(2))
		for (const slot of slots()!) expect(slot.assignedElements()).toHaveLength(1)
		const restored = layer.querySelectorAll('iframe')
		expect(restored).toHaveLength(2)
		restored.forEach((iframe, i) => expect(iframe).toBe(iframes[i]))
	})

	it('responds when an iframe is inserted, culled or removed inside a mounted shape', async () => {
		const { editor, id, layer } = await setup()
		const other = createShapeId()
		act(() => {
			editor.createShapes([
				{ id, type: 'geo' },
				{ id: other, type: 'geo' },
			])
		})
		const first = await waitFor(() => {
			const shape = layer.querySelector<HTMLElement>(`[data-shape-id="${id}"]`)
			expect(shape).toBeTruthy()
			return shape!
		})
		const second = layer.querySelector<HTMLElement>(`[data-shape-id="${other}"]`)!
		expect(layer.shadowRoot).toBeNull()
		const iframe = first.appendChild(document.createElement('iframe'))
		await waitFor(() => expect(second.assignedSlot?.name).toBeTruthy())
		act(() => {
			editor.updateShape({ id, type: 'geo', x: 2000 })
		})
		await waitFor(() => expect(second.assignedSlot?.name).toBe(''))
		act(() => {
			editor.updateShape({ id, type: 'geo', x: 0 })
		})
		await waitFor(() => expect(second.assignedSlot?.name).toBeTruthy())
		iframe.remove()
		await waitFor(() => expect(second.assignedSlot?.name).toBe(''))
	})
})
