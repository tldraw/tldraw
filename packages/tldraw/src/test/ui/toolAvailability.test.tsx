import { act } from '@testing-library/react'
import { atom } from '@tldraw/editor'
import { Tldraw } from '../../lib/Tldraw'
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
	it('hides and disables a tool whose predicate throws, without breaking the UI', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {})
		const overrides: TLUiOverrides = {
			tools(_editor, tools) {
				tools.draw = {
					...tools.draw,
					isAvailable: () => {
						throw new Error('isAvailable')
					},
				}
				tools.eraser = {
					...tools.eraser,
					isEnabled: () => {
						throw new Error('isEnabled')
					},
				}
				return tools
			},
		}
		const { editor } = await renderTldrawComponentWithEditor(
			(onMount) => <Tldraw onMount={onMount} overrides={overrides} />,
			{ waitForPatterns: false }
		)
		expect([
			button('draw'),
			(button('eraser') as HTMLButtonElement).disabled,
			button('select'),
		]).toEqual([null, true, expect.anything()])
		pressD()
		expect(editor.getCurrentToolId()).toBe('select')
		expect(error).toHaveBeenCalled()
		error.mockRestore()
	})
})
