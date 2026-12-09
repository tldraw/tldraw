import { act } from '@testing-library/react'
import { atom, createShapeId, GeoShapeGeoStyle, TLPointerEventInfo } from '@tldraw/editor'
import { onTestFinished, vi } from 'vitest'
import { Tldraw } from '../../lib/Tldraw'
import { TLUiToolsContextType, useTools } from '../../lib/ui/hooks/useTools'
import { TLUiOverrides } from '../../lib/ui/overrides'
import { renderTldrawComponentWithEditor } from '../testutils/renderTldrawComponent'

const button = (tool: string) => document.querySelector(`[data-testid="tools.${tool}"]`)

function press(key: string) {
	act(() => {
		document.body.dispatchEvent(
			new KeyboardEvent('keydown', { key, code: `Key${key.toUpperCase()}`, bubbles: true })
		)
	})
}

describe('tool availability', () => {
	it('hides a tool and ignores its shortcut while isAvailable returns false', async () => {
		const drawAllowed = atom('draw allowed', true)
		const overrides: TLUiOverrides = {
			tools(_editor, tools) {
				tools.draw = { ...tools.draw, isAvailable: () => drawAllowed.get() }
				return tools
			},
		}
		const { editor } = await renderTldrawComponentWithEditor(
			(onMount) => <Tldraw onMount={onMount} overrides={overrides} />,
			{ waitForPatterns: false }
		)
		expect(button('draw')).not.toBeNull()

		press('d')
		expect(editor.getCurrentToolId()).toBe('draw')

		act(() => drawAllowed.set(false))
		expect([button('draw'), button('select')]).toEqual([null, expect.anything()])
		expect(editor.getCurrentToolId()).toBe('select')
		press('d')
		expect(editor.getCurrentToolId()).toBe('select')

		act(() => drawAllowed.set(true))
		expect(button('draw')).not.toBeNull()
		press('d')
		expect(editor.getCurrentToolId()).toBe('draw')
	})

	it('hides the tools that are not readonlyOk in readonly mode', async () => {
		const { editor } = await renderTldrawComponentWithEditor(
			(onMount) => <Tldraw onMount={onMount} />,
			{ waitForPatterns: false }
		)
		act(() => editor.setCurrentTool('draw'))
		act(() => editor.updateInstanceState({ isReadonly: true }))
		expect(editor.getCurrentToolId()).toBe('select')
		expect([button('draw'), button('select'), button('hand')]).toEqual([
			null,
			expect.anything(),
			expect.anything(),
		])
		press('d')
		expect(editor.getCurrentToolId()).toBe('select')
	})

	it('disables a tool, ignores its shortcut and leaves it while isEnabled returns false', async () => {
		const drawAllowed = atom('draw allowed', true)
		const overrides: TLUiOverrides = {
			tools(_editor, tools) {
				tools.draw = { ...tools.draw, isEnabled: () => drawAllowed.get() }
				return tools
			},
		}
		const { editor } = await renderTldrawComponentWithEditor(
			(onMount) => <Tldraw onMount={onMount} overrides={overrides} />,
			{ waitForPatterns: false }
		)
		const drawButton = () => button('draw') as HTMLButtonElement
		press('d')
		expect([editor.getCurrentToolId(), drawButton().disabled]).toEqual(['draw', false])

		act(() => drawAllowed.set(false))
		expect([editor.getCurrentToolId(), drawButton().disabled]).toEqual(['select', true])
		press('d')
		expect(editor.getCurrentToolId()).toBe('select')
	})

	it('ignores onSelect of a tool that is not enabled when it is called directly', async () => {
		const drawAllowed = atom('draw allowed', false)
		const overrides: TLUiOverrides = {
			tools(_editor, tools) {
				tools.draw = { ...tools.draw, isEnabled: () => drawAllowed.get() }
				return tools
			},
		}
		let tools: TLUiToolsContextType = {}
		function GrabTools() {
			tools = useTools()
			return null
		}
		const { editor } = await renderTldrawComponentWithEditor(
			(onMount) => (
				<Tldraw
					onMount={onMount}
					overrides={overrides}
					components={{ InFrontOfTheCanvas: GrabTools }}
				/>
			),
			{ waitForPatterns: false }
		)
		act(() => tools.draw.onSelect('toolbar'))
		expect(editor.getCurrentToolId()).toBe('select')

		act(() => drawAllowed.set(true))
		act(() => tools.draw.onSelect('toolbar'))
		expect(editor.getCurrentToolId()).toBe('draw')
	})

	// Custom UI can call onDragStart without going through the toolbar button, which is what drops
	// pointer events for a disabled tool. Without the gate, such a call creates the shape anyway.
	it('ignores onDragStart of a tool that is not available or not enabled when it is called directly', async () => {
		const arrowEnabled = atom('arrow enabled', false)
		const rectangleAvailable = atom('rectangle available', false)
		const overrides: TLUiOverrides = {
			tools(_editor, tools) {
				tools.arrow = { ...tools.arrow, isEnabled: () => arrowEnabled.get() }
				tools.rectangle = { ...tools.rectangle, isAvailable: () => rectangleAvailable.get() }
				return tools
			},
		}
		let tools: TLUiToolsContextType = {}
		function GrabTools() {
			tools = useTools()
			return null
		}
		const { editor } = await renderTldrawComponentWithEditor(
			(onMount) => (
				<Tldraw
					onMount={onMount}
					overrides={overrides}
					components={{ InFrontOfTheCanvas: GrabTools }}
				/>
			),
			{ waitForPatterns: false }
		)
		const info: TLPointerEventInfo = {
			type: 'pointer',
			target: 'canvas',
			name: 'pointer_move',
			point: { x: 100, y: 100 },
			pointerId: 1,
			button: 0,
			isPen: false,
			shiftKey: false,
			altKey: false,
			ctrlKey: false,
			metaKey: false,
			accelKey: false,
		}
		const existing = createShapeId('existing')
		act(() => {
			editor.createShape({ id: existing, type: 'geo' })
			editor.select(existing)
		})
		const snapshot = () => ({
			tool: editor.getPath(),
			selected: editor.getSelectedShapeIds(),
			shapes: editor.getCurrentPageShapeIds().size,
		})
		const before = snapshot()

		act(() => tools.arrow.onDragStart!('toolbar', info))
		act(() => tools.rectangle.onDragStart!('toolbar', info))
		expect(snapshot()).toEqual(before)

		act(() => arrowEnabled.set(true))
		act(() => tools.arrow.onDragStart!('toolbar', info))
		const [arrow] = editor.getSelectedShapes()
		expect({ ...snapshot(), type: arrow?.type }).toEqual({
			tool: 'select.translating',
			selected: [arrow.id],
			shapes: 2,
			type: 'arrow',
		})
	})

	// An unavailable tool's key must reach the browser and any other handler, as if the tool didn't
	// exist, while a disabled tool still owns its key, or pressing it would fall through to them.
	it('lets the shortcut of an unavailable tool through but swallows a disabled one', async () => {
		const drawState = atom<'unavailable' | 'disabled' | 'enabled'>('draw state', 'unavailable')
		const overrides: TLUiOverrides = {
			tools(_editor, tools) {
				tools.draw = {
					...tools.draw,
					isAvailable: () => drawState.get() !== 'unavailable',
					isEnabled: () => drawState.get() === 'enabled',
				}
				return tools
			},
		}
		const { editor } = await renderTldrawComponentWithEditor(
			(onMount) => <Tldraw onMount={onMount} overrides={overrides} />,
			{ waitForPatterns: false }
		)
		const pressDIn = (state: 'unavailable' | 'disabled' | 'enabled') => {
			act(() => {
				editor.setCurrentTool('select')
				drawState.set(state)
			})
			const event = new KeyboardEvent('keydown', {
				key: 'd',
				code: 'KeyD',
				bubbles: true,
				cancelable: true,
			})
			act(() => {
				document.body.dispatchEvent(event)
			})
			return { prevented: event.defaultPrevented, tool: editor.getCurrentToolId() }
		}

		expect([pressDIn('unavailable'), pressDIn('disabled'), pressDIn('enabled')]).toEqual([
			{ prevented: false, tool: 'select' },
			{ prevented: true, tool: 'select' },
			{ prevented: true, tool: 'draw' },
		])
	})

	it('disables a tool whose predicate throws, without breaking the editor', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {})
		const overrides: TLUiOverrides = {
			tools(_editor, tools) {
				tools.draw = {
					...tools.draw,
					isAvailable: () => {
						throw new Error('boom')
					},
				}
				tools.eraser = {
					...tools.eraser,
					isEnabled: () => {
						throw new Error('boom')
					},
				}
				return tools
			},
		}
		onTestFinished(() => error.mockRestore())
		const { editor } = await renderTldrawComponentWithEditor(
			(onMount) => <Tldraw onMount={onMount} overrides={overrides} />,
			{ waitForPatterns: false }
		)
		expect([
			(button('draw') as HTMLButtonElement).disabled,
			(button('eraser') as HTMLButtonElement).disabled,
		]).toEqual([true, true])
		press('d')
		expect(editor.getCurrentToolId()).toBe('select')
		// Reported once per tool and predicate, not on every render
		expect(error.mock.calls.map((call) => call[0])).toEqual([
			'The "draw" tool\'s isAvailable threw',
			'The "eraser" tool\'s isEnabled threw',
		])
	})

	it('leaves the geo tool when the user picks a geo style whose tool is disabled', async () => {
		const overrides: TLUiOverrides = {
			tools(_editor, tools) {
				tools.ellipse = { ...tools.ellipse, isEnabled: () => false }
				return tools
			},
		}
		const { editor } = await renderTldrawComponentWithEditor(
			(onMount) => <Tldraw onMount={onMount} overrides={overrides} />,
			{ waitForPatterns: false }
		)
		act(() => {
			editor.setStyleForNextShapes(GeoShapeGeoStyle, 'rectangle')
			editor.setCurrentTool('geo')
		})
		act(() => editor.setStyleForNextShapes(GeoShapeGeoStyle, 'ellipse'))
		expect(editor.getCurrentToolId()).toBe('select')
	})

	it.each(['isAvailable', 'isEnabled'] as const)(
		'ignores g while the last geo style has a tool whose %s returns false',
		async (predicate) => {
			const rectangleAllowed = atom('rectangle allowed', false)
			const overrides: TLUiOverrides = {
				tools(_editor, tools) {
					tools.rectangle = { ...tools.rectangle, [predicate]: () => rectangleAllowed.get() }
					return tools
				},
			}
			const { editor } = await renderTldrawComponentWithEditor(
				(onMount) => <Tldraw onMount={onMount} overrides={overrides} />,
				{ waitForPatterns: false }
			)
			act(() => editor.setStyleForNextShapes(GeoShapeGeoStyle, 'rectangle'))
			press('g')
			expect(editor.getCurrentToolId()).toBe('select')

			// The gate follows the last geo style, not every geo tool
			act(() => editor.setStyleForNextShapes(GeoShapeGeoStyle, 'ellipse'))
			press('g')
			expect(editor.getCurrentToolId()).toBe('geo')

			act(() => {
				editor.setCurrentTool('select')
				editor.setStyleForNextShapes(GeoShapeGeoStyle, 'rectangle')
				rectangleAllowed.set(true)
			})
			press('g')
			expect(editor.getCurrentToolId()).toBe('geo')
		}
	)

	it('lets code select a disabled tool on purpose', async () => {
		const overrides: TLUiOverrides = {
			tools(_editor, tools) {
				tools.draw = { ...tools.draw, isEnabled: () => false }
				return tools
			},
		}
		const { editor } = await renderTldrawComponentWithEditor(
			(onMount) => <Tldraw onMount={onMount} overrides={overrides} />,
			{ waitForPatterns: false }
		)
		act(() => editor.setCurrentTool('draw'))
		expect(editor.getCurrentToolId()).toBe('draw')
	})
})
