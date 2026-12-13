import { act } from '@testing-library/react'
import { Profiler } from 'react'
import { vi } from 'vitest'
import { renderTldrawComponentWithEditor } from '../../../test/testutils/renderTldrawComponent'
import { Tldraw } from '../../Tldraw'
import { PatternFill } from './PatternFill'

it('updates a scaled fill only when its pattern changes', async () => {
	const onRender = vi.fn()
	const { editor, rendered } = await renderTldrawComponentWithEditor(
		(onMount) => (
			<Tldraw hideUi onMount={onMount}>
				<svg data-testid="fill">
					<Profiler id="pattern" onRender={onRender}>
						<PatternFill d="M0 0" fillColor="white" patternFillFallbackColor="gray" scale={2} />
					</Profiler>
				</svg>
			</Tldraw>
		),
		{ waitForPatterns: true }
	)
	const fill = rendered.getByTestId('fill')
	const pattern = fill.querySelector('pattern')!
	const initial = pattern.getAttribute('href')
	onRender.mockClear()
	act(() => {
		editor.setCamera({ x: 0, y: 0, z: 0.8 })
	})
	expect(onRender).not.toHaveBeenCalled()

	act(() => {
		editor.setCamera({ x: 0, y: 0, z: 0.5 })
	})
	expect(pattern.getAttribute('href')).not.toBe(initial)

	act(() => {
		editor.setCamera({ x: 0, y: 0, z: 0.09 })
	})
	expect(fill.querySelector('pattern')).toBeNull()
	expect(fill.lastElementChild?.getAttribute('fill')).toBe('gray')
})

it('only mounts tiles for requested zoom levels and shares them between shapes', async () => {
	const { editor, rendered } = await renderTldrawComponentWithEditor(
		(onMount) => <Tldraw hideUi onMount={onMount} />,
		{ waitForPatterns: true }
	)
	const defs = rendered.getByTestId('ready-pattern-fill-defs')
	expect(defs.children).toHaveLength(0)

	act(() => {
		editor.createShapes([
			{ type: 'geo', props: { fill: 'pattern' } },
			{ type: 'geo', x: 120, props: { fill: 'pattern' } },
		])
	})
	expect(defs.children).toHaveLength(1)
	const initial = defs.firstElementChild
	act(() => {
		editor.setCamera({ x: 0, y: 0, z: 2 })
	})
	expect(defs.children).toHaveLength(2)
	act(() => {
		editor.setCamera({ x: 0, y: 0, z: 1 })
	})
	expect(defs.children).toHaveLength(2)
	expect(defs.firstElementChild).toBe(initial)
})
