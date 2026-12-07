import { act, fireEvent, render, screen } from '@testing-library/react'
import { createTLStore, definePlugin, type Editor } from '@tldraw/core'
import { canvasLayerSlot } from '../react/canvasLayers'
import { createDefaultPlugins } from '../react/defaultPlugins'
import { TldrawEditor } from '../TldrawEditor'

function Pins() {
	return <button data-testid="pin">pin</button>
}

const pinsPlugin = definePlugin({
	id: 'pins',
	setup(ctx) {
		ctx.contribute(canvasLayerSlot, { id: 'pins', component: Pins })
	},
})

describe('canvasLayerSlot', () => {
	it('draws a plugin layer in front of the canvas, and keeps its pointer events from the canvas', async () => {
		let editor!: Editor
		const store = createTLStore({ shapeUtils: [], bindingUtils: [] })
		await act(async () => {
			render(
				<TldrawEditor
					store={store}
					plugins={[...createDefaultPlugins(), pinsPlugin]}
					onMount={(e) => void (editor = e)}
				/>
			)
		})

		const pin = screen.getByTestId('pin')
		expect(pin.closest('.tl-canvas__in-front')).not.toBeNull()

		const onEvent = vi.fn()
		editor.on('event', onEvent)
		fireEvent.pointerDown(pin, { pointerId: 1 })
		expect(onEvent).not.toHaveBeenCalledWith(expect.objectContaining({ name: 'pointer_down' }))
	})
})
