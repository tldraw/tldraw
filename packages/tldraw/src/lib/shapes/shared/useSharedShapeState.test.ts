import { act, renderHook } from '@testing-library/react'
import { createShapeId, getComputedInstance } from '@tldraw/editor'
import { TestEditor } from '../../../test/TestEditor'
import { useIsOnlySelected, useZoomMatches } from './useSharedShapeState'

let editor: TestEditor
beforeEach(() => {
	editor = new TestEditor()
})
afterEach(() => editor.dispose())

it('shares a zoom subscription, tracks each threshold and detaches after the last unmount', () => {
	const zoom = getComputedInstance(editor, 'getEfficientZoomLevel')
	const before = zoom.children.size()
	const first = renderHook((threshold) => useZoomMatches(editor, (z) => z < threshold), {
		initialProps: 0.75,
	})
	const second = renderHook(() => useZoomMatches(editor, (z) => z < 0.25))
	expect(zoom.children.size()).toBe(before + 1)
	act(() => {
		editor.setCamera({ x: 0, y: 0, z: 0.5 })
	})
	expect(first.result.current).toBe(true)
	expect(second.result.current).toBe(false)
	first.rerender(0.4)
	expect(first.result.current).toBe(false)
	first.unmount()
	act(() => {
		editor.setCamera({ x: 0, y: 0, z: 0.2 })
	})
	expect(second.result.current).toBe(true)
	second.unmount()
	expect(zoom.children.size()).toBe(before)
})

it('only rerenders shapes whose selection changed', () => {
	const a = createShapeId()
	const b = createShapeId()
	editor.createShapes([
		{ id: a, type: 'geo' },
		{ id: b, type: 'geo' },
	])
	const seen: boolean[] = []
	const hook = renderHook(() => {
		const selected = useIsOnlySelected(editor, a)
		seen.push(selected)
	})
	act(() => {
		editor.select(b)
	})
	act(() => {
		editor.select(a)
	})
	act(() => {
		editor.select(a, b)
	})
	expect(seen).toEqual([false, true, false])
	hook.unmount()
})
