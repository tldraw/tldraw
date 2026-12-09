import { act, waitFor } from '@testing-library/react'
import { Box, createShapeId, tlenv } from '@tldraw/editor'
import { Tldraw } from '../lib/Tldraw'
import { renderTldrawComponentWithEditor } from './testutils/renderTldrawComponent'

async function setup() {
	const { editor, rendered } = await renderTldrawComponentWithEditor(
		(onMount) => <Tldraw hideUi onMount={onMount} />,
		{ waitForPatterns: false }
	)
	act(() => {
		editor.updateViewportScreenBounds(new Box(0, 0, 800, 600))
		editor.setCamera({ x: 0, y: 0, z: 1 })
	})
	const layer = rendered.container.querySelector('.tl-shapes')!
	return { editor, layer, rendered }
}

describe('Safari iframe compositing', () => {
	const wasSafari = tlenv.isSafari
	beforeEach(() => {
		tlenv.isSafari = true
	})
	afterEach(() => {
		tlenv.isSafari = wasSafari
	})

	it('groups shapes by paint order without moving iframe or highlight nodes', async () => {
		const { editor, layer } = await setup()
		const id = createShapeId()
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
		rendered.rerender(<Tldraw hideUi components={{ OnTheCanvas: () => null }} />)
		await waitFor(() => expect(slots()).toHaveLength(0))
		expect(layer.querySelector('[slot]')).toBeNull()

		rendered.rerender(<Tldraw hideUi />)
		await waitFor(() => expect(slots()).toHaveLength(2))
		for (const slot of slots()!) expect(slot.assignedElements()).toHaveLength(1)
		const restored = layer.querySelectorAll('iframe')
		expect(restored).toHaveLength(2)
		restored.forEach((iframe, i) => expect(iframe).toBe(iframes[i]))
	})

	it('responds when an iframe is inserted, culled or removed inside a mounted shape', async () => {
		const { editor, layer } = await setup()
		const id = createShapeId()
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
