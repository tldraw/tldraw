import type { MouseEvent } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getContextMenuHandlers } from './context-menu'

let tile: HTMLButtonElement

beforeEach(() => {
	tile = document.createElement('button')
	document.body.append(tile)
})

afterEach(() => tile.remove())

/** A right-click's contextmenu as macOS sends it: on the press, with the button still down. */
const pressContextMenu = (open: () => void) =>
	getContextMenuHandlers(open).onContextMenu({
		preventDefault() {},
		target: tile,
		currentTarget: tile,
		button: 2,
		buttons: 2,
		clientX: 10,
		clientY: 20,
	} as unknown as MouseEvent<HTMLElement>)

const release = () => window.dispatchEvent(new Event('pointerup'))

it('opens the menu once, when a press that is still down is released', () => {
	const open = vi.fn()
	pressContextMenu(open)
	expect(open).not.toHaveBeenCalled()
	release()
	release()
	expect(open.mock.calls).toEqual([[tile, { x: 10, y: 20 }]])
})

it('does not open the menu on a later release once the press is cancelled', () => {
	const open = vi.fn()
	pressContextMenu(open)
	window.dispatchEvent(new Event('pointercancel'))
	release()
	expect(open).not.toHaveBeenCalled()
})

it('does not open the menu when its target has gone before the release', () => {
	const open = vi.fn()
	pressContextMenu(open)
	tile.remove()
	release()
	expect(open).not.toHaveBeenCalled()
})

it('does not open the menu on a release after the window lost focus mid-press', () => {
	const open = vi.fn()
	pressContextMenu(open)
	window.dispatchEvent(new Event('blur'))
	release()
	expect(open).not.toHaveBeenCalled()
})
