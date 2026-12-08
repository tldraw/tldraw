import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { RenameInput } from './rename-input'

declare global {
	var IS_REACT_ACT_ENVIRONMENT: boolean
}

let container: HTMLElement
let root: Root

beforeEach(() => {
	globalThis.IS_REACT_ACT_ENVIRONMENT = true
	container = document.createElement('div')
	document.body.append(container)
	root = createRoot(container)
})

afterEach(() => {
	act(() => root.unmount())
	container.remove()
})

const type = (text: string) =>
	act(() => {
		const input = container.querySelector('input')!
		const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
		setValue.call(input, text)
		input.dispatchEvent(new Event('input', { bubbles: true }))
	})

it('saves an edit still pending when it unmounts, and not before, though the name changes under it', () => {
	const onComplete = vi.fn()
	const render = (defaultValue: string) =>
		act(() =>
			root.render(
				<RenameInput defaultValue={defaultValue} onComplete={onComplete} onCancel={() => {}} />
			)
		)
	render('Shapes')
	type('Shap')
	render('Renamed elsewhere')
	expect(onComplete).not.toHaveBeenCalled()

	type('Shapely')
	act(() => root.render(null))
	expect(onComplete.mock.calls).toEqual([['Shapely']])
})

it('saves nothing on unmount when nothing was typed, though the name changed under it', () => {
	const onComplete = vi.fn()
	act(() =>
		root.render(<RenameInput defaultValue="Shapes" onComplete={onComplete} onCancel={() => {}} />)
	)
	act(() =>
		root.render(<RenameInput defaultValue="Renamed" onComplete={onComplete} onCancel={() => {}} />)
	)
	act(() => root.render(null))
	expect(onComplete).not.toHaveBeenCalled()
})
