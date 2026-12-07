import { act } from '@testing-library/react'
import { createShapeId, TLFrameShape } from '@tldraw/editor'
import { Profiler } from 'react'
import { vi } from 'vitest'
import { renderTldrawComponentWithEditor } from '../../../../test/testutils/renderTldrawComponent'
import { Tldraw } from '../../../Tldraw'
import { FrameShapeUtil } from '../FrameShapeUtil'

it('skips translation but repositions the heading on parent rotation and resize', async () => {
	const onRender = vi.fn()
	class ProfiledFrame extends FrameShapeUtil {
		override component(shape: TLFrameShape) {
			return (
				<Profiler id={shape.id} onRender={onRender}>
					{super.component(shape)}
				</Profiler>
			)
		}
	}
	const { editor, rendered } = await renderTldrawComponentWithEditor(
		(onMount) => <Tldraw hideUi onMount={onMount} shapeUtils={[ProfiledFrame]} />,
		{ waitForPatterns: true }
	)
	const id = createShapeId()
	const parentId = createShapeId()
	act(() => {
		editor.createShape({ id: parentId, type: 'frame' })
		editor.createShape({ id, type: 'frame', parentId, props: { w: 100, h: 80 } })
	})
	onRender.mockClear()
	act(() => {
		editor.updateShape({ id: parentId, type: 'frame', x: 50 })
	})
	expect(onRender).not.toHaveBeenCalled()

	const heading = rendered.container.querySelector<HTMLElement>(
		`[data-shape-id="${id}"] .tl-frame-heading`
	)!
	act(() => {
		editor.updateShape({ id: parentId, type: 'frame', rotation: Math.PI })
	})
	expect(heading.style.transform).toContain('translate(100px, 80px) rotate(180deg)')
	act(() => {
		editor.updateShape({ id, type: 'frame', props: { w: 140, h: 90 } })
	})
	expect(heading.style.transform).toContain('translate(140px, 90px) rotate(180deg)')
})
