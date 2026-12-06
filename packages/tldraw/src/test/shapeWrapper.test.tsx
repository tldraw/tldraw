import { act } from '@testing-library/react'
import {
	createShapeId,
	DefaultCanvas,
	DefaultShapeWrapper,
	TLShapeWrapperProps,
} from '@tldraw/editor'
import { forwardRef, Profiler } from 'react'
import { vi } from 'vitest'
import { Tldraw } from '../lib/Tldraw'
import { renderTldrawComponentWithEditor } from './testutils/renderTldrawComponent'

it('moves a default shape without committing React updates and still renders fill changes', async () => {
	const onRender = vi.fn()
	const Canvas = () => (
		<Profiler id="canvas" onRender={onRender}>
			<DefaultCanvas />
		</Profiler>
	)
	const { editor, rendered } = await renderTldrawComponentWithEditor(
		(onMount) => <Tldraw hideUi onMount={onMount} components={{ Canvas }} />,
		{ waitForPatterns: true }
	)
	const id = createShapeId()
	act(() => {
		editor.createShape({ id, type: 'geo' })
	})
	const wrapper = rendered.container.querySelector<HTMLElement>(`[data-shape-id="${id}"]`)!
	const transform = wrapper.style.transform
	onRender.mockClear()
	act(() => {
		editor.updateShape({ id, type: 'geo', x: 100 })
	})
	expect(wrapper.style.transform).not.toBe(transform)
	expect(onRender).not.toHaveBeenCalled()

	act(() => {
		editor.updateShape({ id, type: 'geo', props: { fill: 'solid' } })
	})
	expect(wrapper.dataset.shapeIsFilled).toBe('true')
})

it('passes the latest position to a custom shape wrapper', async () => {
	const ShapeWrapper = forwardRef<HTMLDivElement, TLShapeWrapperProps>(
		function Wrapper(props, ref) {
			return <DefaultShapeWrapper {...props} ref={ref} data-x={props.shape.x} />
		}
	)
	const { editor, rendered } = await renderTldrawComponentWithEditor(
		(onMount) => <Tldraw hideUi onMount={onMount} components={{ ShapeWrapper }} />,
		{ waitForPatterns: false }
	)
	const id = createShapeId()
	act(() => {
		editor.createShape({ id, type: 'geo' })
	})
	act(() => {
		editor.updateShape({ id, type: 'geo', x: 100 })
	})
	expect(rendered.container.querySelector(`[data-shape-id="${id}"]`)?.getAttribute('data-x')).toBe(
		'100'
	)
})
