import { act } from '@testing-library/react'
import { Box, createShapeId, Editor } from '@tldraw/editor'
import { Tldraw } from '../lib/Tldraw'
import { TldrawUiMenuToolItem } from '../lib/ui/components/primitives/menus/TldrawUiMenuToolItem'
import { DefaultToolbar } from '../lib/ui/components/Toolbar/DefaultToolbar'
import { TLUiComponents } from '../lib/ui/context/components'
import { renderTldrawComponentWithEditor } from './testutils/renderTldrawComponent'

// These tests drive the toolbar button's real pointer handlers (useDraggableEvents) rather than
// calling onDragStart directly, so the drag-out threshold is exercised the way a device exercises
// it. jsdom has no layout, so the toolbar's rect and the viewport are stubbed.

// A 400×48 toolbar pill along the bottom of the window.
const toolbarRect = { left: 100, top: 900, right: 500, bottom: 948 }

type PointerType = 'mouse' | 'pen' | 'touch'

function pointerEvent(type: string, x: number, y: number, pointerType: PointerType) {
	return new PointerEvent(type, {
		bubbles: true,
		cancelable: true,
		clientX: x,
		clientY: y,
		button: 0,
		pointerId: 1,
		pointerType,
		isPrimary: true,
	})
}

let editor: Editor
let button: HTMLElement

async function mount(components?: TLUiComponents) {
	;({ editor } = await renderTldrawComponentWithEditor(
		(onMount) => <Tldraw onMount={onMount} components={components} />,
		{ waitForPatterns: false }
	))
	button = document.querySelector('[data-testid="tools.arrow"]') as HTMLElement
	const toolbar = button.closest('.tlui-toolbar') as HTMLElement
	toolbar.getBoundingClientRect = () =>
		({
			...toolbarRect,
			x: toolbarRect.left,
			y: toolbarRect.top,
			width: toolbarRect.right - toolbarRect.left,
			height: toolbarRect.bottom - toolbarRect.top,
			toJSON() {},
		}) as DOMRect
	// jsdom's viewport is 1×1, which puts every pointer at the screen edge. The editor's real tick
	// loop then edge-scrolls the camera once 200ms pass mid-drag, so slow runs fail.
	editor.updateViewportScreenBounds(new Box(0, 0, 1200, 1000))
}

async function press(x: number, y: number, pointerType: PointerType) {
	await act(async () => {
		button.dispatchEvent(pointerEvent('pointerdown', x, y, pointerType))
	})
}

// The button holds pointer capture, so moves keep arriving on it after the pointer leaves it.
async function move(x: number, y: number, pointerType: PointerType) {
	await act(async () => {
		button.dispatchEvent(pointerEvent('pointermove', x, y, pointerType))
	})
}

// jsdom doesn't synthesize a click from pointerup, so dispatch it by hand.
async function release(x: number, y: number, pointerType: PointerType) {
	await act(async () => {
		button.dispatchEvent(pointerEvent('pointerup', x, y, pointerType))
		button.dispatchEvent(
			new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y })
		)
	})
}

// The editor queues pointer moves until the next tick.
async function tick() {
	await act(async () => {
		editor.emit('tick', 16)
	})
}

function shapeTypes() {
	return editor.getCurrentPageShapes().map((s) => s.type)
}

describe('dragging a tool out of the toolbar', () => {
	beforeEach(() => mount())

	it('does not start a drag while the pointer stays inside the toolbar, however far it moves', async () => {
		await press(300, 924, 'mouse')
		await move(306, 924, 'mouse') // past the 4px mouse threshold
		await move(480, 948, 'mouse') // 180px, past the 25px coarse threshold, right on the bottom edge
		expect(shapeTypes()).toEqual([])

		await release(480, 948, 'mouse')
		expect(shapeTypes()).toEqual([])
		expect(editor.getCurrentToolId()).toBe('arrow') // the press was a click
	})

	it('treats a pen tap that slides along the toolbar as a click', async () => {
		await press(300, 924, 'pen')
		await move(340, 926, 'pen') // 40px along the toolbar, past the 25px coarse threshold
		await release(340, 926, 'pen')

		expect(shapeTypes()).toEqual([])
		expect(editor.getCurrentToolId()).toBe('arrow')
	})

	it('starts a drag once the pointer leaves the toolbar', async () => {
		await press(300, 924, 'mouse')
		await move(300, 880, 'mouse')
		expect(shapeTypes()).toEqual(['arrow'])
		expect(editor.getPath()).toBe('select.translating')

		// The shape is created at the press point and moved under the pointer right away.
		await tick()
		const { x, y } = editor.getShapePageBounds(editor.getCurrentPageShapes()[0])!.center
		const pointer = editor.screenToPage({ x: 300, y: 880 })
		expect({ x, y }).toEqual({ x: pointer.x, y: pointer.y })

		// The click that follows a drag doesn't select the tool.
		await release(300, 880, 'mouse')
		expect(editor.getPath()).toBe('select.idle')
		expect(shapeTypes()).toEqual(['arrow'])
	})

	it('guards a pen press at the toolbar edge with the coarse threshold', async () => {
		await press(300, 902, 'pen') // 2px inside the top edge
		await move(300, 895, 'pen') // 5px outside, 7px travelled
		expect(shapeTypes()).toEqual([])

		await move(300, 870, 'pen') // 32px travelled
		expect(shapeTypes()).toEqual(['arrow'])
	})

	it('guards a mouse press at the toolbar edge with the mouse threshold', async () => {
		await press(300, 902, 'mouse')
		await move(300, 899, 'mouse') // 1px outside, 3px travelled
		expect(shapeTypes()).toEqual([])

		await move(300, 895, 'mouse') // 7px travelled
		expect(shapeTypes()).toEqual(['arrow'])
	})

	it('reads the pointer type from the event, not the editor coarse pointer state', async () => {
		await press(300, 902, 'pen')
		// In the browser the coarse pointer flag reaches the instance state a frame after the
		// pointer down, so it still says "mouse" during the first pen tap after mouse use. The sync
		// is synchronous in tests, so force the stale value by hand.
		await act(async () => {
			editor.updateInstanceState({ isCoarsePointer: false })
		})
		await move(300, 890, 'pen') // 12px travelled: past the mouse threshold, not the pen one
		expect(shapeTypes()).toEqual([])
	})
})

// Screen readers and scripts can press a button with pointer events that no active pointer backs,
// and browsers refuse to capture or release those.
describe('pressing a tool with a pointer that is not active', () => {
	beforeEach(() => mount())
	afterEach(() => vi.restoreAllMocks())

	it('selects the tool without throwing', async () => {
		const throwNotFound = () => {
			throw new DOMException('No active pointer with the given id is found.', 'NotFoundError')
		}
		vi.spyOn(Element.prototype, 'setPointerCapture').mockImplementation(throwNotFound)
		vi.spyOn(Element.prototype, 'releasePointerCapture').mockImplementation(throwNotFound)
		const errors: string[] = []
		const onError = (e: ErrorEvent) => {
			e.preventDefault()
			errors.push(e.error.name)
		}
		window.addEventListener('error', onError)

		try {
			await press(300, 924, 'mouse')
			await release(300, 924, 'mouse')
		} finally {
			window.removeEventListener('error', onError)
		}

		expect({ errors, tool: editor.getCurrentToolId() }).toEqual({ errors: [], tool: 'arrow' })
	})
})

describe('dragging a disabled tool out of the toolbar', () => {
	beforeEach(() =>
		mount({
			Toolbar: () => (
				<DefaultToolbar>
					<TldrawUiMenuToolItem toolId="arrow" disabled />
				</DefaultToolbar>
			),
		})
	)

	it('leaves the current tool, the selection and the page alone', async () => {
		const id = createShapeId()
		act(() => {
			editor.createShape({ id, type: 'geo', x: 0, y: 0 })
			editor.select(id)
			editor.setCurrentTool('hand')
		})
		expect((button as HTMLButtonElement).disabled).toBe(true)

		await press(300, 924, 'mouse')
		await move(300, 880, 'mouse')
		await release(300, 880, 'mouse')

		expect({
			tool: editor.getCurrentToolId(),
			selection: editor.getSelectedShapeIds(),
			shapes: shapeTypes(),
		}).toEqual({ tool: 'hand', selection: [id], shapes: ['geo'] })
	})
})
