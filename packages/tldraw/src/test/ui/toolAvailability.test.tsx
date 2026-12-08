import { act } from '@testing-library/react'
import { atom, GeoShapeGeoStyle } from '@tldraw/editor'
import { onTestFinished, vi } from 'vitest'
import { Tldraw } from '../../lib/Tldraw'
import { TLUiToolsContextType, useTools } from '../../lib/ui/hooks/useTools'
import { TLUiOverrides } from '../../lib/ui/overrides'
import { renderTldrawComponentWithEditor } from '../testutils/renderTldrawComponent'

const button = (tool: string) => document.querySelector(`[data-testid="tools.${tool}"]`)

function pressD() {
	act(() => {
		document.body.dispatchEvent(
			new KeyboardEvent('keydown', { key: 'd', code: 'KeyD', bubbles: true })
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

		pressD()
		expect(editor.getCurrentToolId()).toBe('draw')

		act(() => drawAllowed.set(false))
		expect([button('draw'), button('select')]).toEqual([null, expect.anything()])
		expect(editor.getCurrentToolId()).toBe('select')
		pressD()
		expect(editor.getCurrentToolId()).toBe('select')

		act(() => drawAllowed.set(true))
		expect(button('draw')).not.toBeNull()
		pressD()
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
		pressD()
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
		pressD()
		expect([editor.getCurrentToolId(), drawButton().disabled]).toEqual(['draw', false])

		act(() => drawAllowed.set(false))
		expect([editor.getCurrentToolId(), drawButton().disabled]).toEqual(['select', true])
		pressD()
		expect(editor.getCurrentToolId()).toBe('select')
	})

	it('ignores onSelect and onDragStart of a tool that is not enabled, however they are called', async () => {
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
		pressD()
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

	it('takes the state of the media and embed tools from their actions', async () => {
		const overrides: TLUiOverrides = {
			actions(_editor, actions) {
				actions['insert-media'] = { ...actions['insert-media'], isAvailable: () => false }
				actions['insert-embed'] = { ...actions['insert-embed'], isEnabled: () => false }
				return actions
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
		expect([tools.asset.isAvailable!(editor), tools.embed.isEnabled!(editor)]).toEqual([
			false,
			false,
		])
	})
})
