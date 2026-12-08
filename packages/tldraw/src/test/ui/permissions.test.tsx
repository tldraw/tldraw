import { act } from '@testing-library/react'
import { createShapeId } from '@tldraw/editor'
import { useEffect } from 'react'
import { Tldraw } from '../../lib/Tldraw'
import { getActionState } from '../../lib/ui/context/action-state'
import { TLUiActionsContextType, useActions } from '../../lib/ui/context/actions'
import { onDragFromToolbarToCreateShape } from '../../lib/ui/hooks/useTools'
import { renderTldrawComponentWithEditor } from '../testutils/renderTldrawComponent'

const id = createShapeId('a')

describe('the default actions ask permissions', () => {
	function ActionCapturer({ onCapture }: { onCapture(actions: TLUiActionsContextType): void }) {
		const actions = useActions()
		useEffect(() => onCapture(actions), [actions, onCapture])
		return null
	}

	it('disables delete, duplicate and align by permission', async () => {
		let actions: TLUiActionsContextType = {}
		const { editor } = await renderTldrawComponentWithEditor(
			(onMount) => (
				<Tldraw onMount={onMount}>
					<ActionCapturer
						onCapture={(a) => {
							actions = a
						}}
					/>
				</Tldraw>
			),
			{ waitForPatterns: false }
		)
		const other = createShapeId('b')
		act(() => {
			editor.createShapes([
				{ id, type: 'geo', x: 0, y: 0 },
				{ id: other, type: 'geo', x: 200, y: 0 },
			])
			editor.select(id, other)
		})
		const isEnabled = (actionId: string) => getActionState(editor, actions[actionId]).enabled
		expect([isEnabled('delete'), isEnabled('duplicate'), isEnabled('align-left')]).toEqual([
			true,
			true,
			true,
		])

		const seen: unknown[] = []
		editor.registerPermissionHandler('delete-shapes', (data) => {
			seen.push(data)
			return false
		})
		editor.registerPermissionHandler('create-shapes', () => false)
		editor.registerPermissionHandler('update-shapes', () => false)
		expect([isEnabled('delete'), isEnabled('duplicate'), isEnabled('align-left')]).toEqual([
			false,
			false,
			false,
		])
		expect(seen).toContainEqual({ shapes: editor.getSelectedShapes() })
	})

	it('disables delete and duplicate for a group whose child the handler rejects', async () => {
		let actions: TLUiActionsContextType = {}
		const { editor } = await renderTldrawComponentWithEditor(
			(onMount) => (
				<Tldraw onMount={onMount}>
					<ActionCapturer
						onCapture={(a) => {
							actions = a
						}}
					/>
				</Tldraw>
			),
			{ waitForPatterns: false }
		)
		const other = createShapeId('b')
		act(() => {
			editor.createShapes([
				{ id, type: 'geo', x: 0, y: 0 },
				{ id: other, type: 'geo', x: 200, y: 0 },
			])
			editor.groupShapes([id, other])
		})
		const isEnabled = (actionId: string) => getActionState(editor, actions[actionId]).enabled
		const rejectsA = (data?: { shapes: { id?: string }[] }) =>
			!data?.shapes.some((s) => s.id === id)
		editor.registerPermissionHandler('delete-shapes', rejectsA)
		editor.registerPermissionHandler('create-shapes', rejectsA)
		expect([isEnabled('delete'), isEnabled('duplicate')]).toEqual([false, false])
	})

	it("enables ungroup and remove frame when a child can't be deleted, since they keep it", async () => {
		let actions: TLUiActionsContextType = {}
		const { editor } = await renderTldrawComponentWithEditor(
			(onMount) => (
				<Tldraw onMount={onMount}>
					<ActionCapturer
						onCapture={(a) => {
							actions = a
						}}
					/>
				</Tldraw>
			),
			{ waitForPatterns: false }
		)
		const other = createShapeId('b')
		const frame = createShapeId('frame')
		act(() => {
			editor.createShapes([
				{ id, type: 'geo', x: 0, y: 0 },
				{ id: other, type: 'geo', x: 200, y: 0 },
				{ id: frame, type: 'frame', x: 1000, y: 0, props: { w: 400, h: 400 } },
				{ id: createShapeId('c'), type: 'geo', x: 50, y: 50, parentId: frame },
			])
			editor.groupShapes([id, other])
		})
		const groupId = editor.getOnlySelectedShape()!.id
		const isEnabled = (actionId: string) => getActionState(editor, actions[actionId]).enabled
		editor.registerPermissionHandler(
			'delete-shapes',
			(data) => !data?.shapes.some((s) => s.type === 'geo')
		)
		expect(isEnabled('ungroup')).toBe(true)
		act(() => editor.select(frame))
		expect(isEnabled('remove-frame')).toBe(true)
		editor.registerPermissionHandler('delete-shapes', (data) =>
			data?.shapes.every((s) => s.id !== groupId && s.id !== frame)
		)
		expect(isEnabled('remove-frame')).toBe(false)
		act(() => editor.select(groupId))
		expect(isEnabled('ungroup')).toBe(false)
	})
})

describe('the default tools ask permissions', () => {
	it('disables a toolbar tool, and its shortcut does nothing, while a permission is rejected', async () => {
		const { editor } = await renderTldrawComponentWithEditor(
			(onMount) => <Tldraw onMount={onMount} />,
			{
				waitForPatterns: false,
			}
		)
		const drawButton = () =>
			document.querySelector('[data-testid="tools.draw"]') as HTMLButtonElement
		expect(drawButton().disabled).toBe(false)
		const pressD = () =>
			act(() => {
				document.body.dispatchEvent(
					new KeyboardEvent('keydown', { key: 'd', code: 'KeyD', bubbles: true })
				)
			})
		pressD()
		expect(editor.getCurrentToolId()).toBe('draw')
		editor.setCurrentTool('select')

		act(() => {
			editor.registerPermissionHandler('create-shapes', () => false)
		})
		expect(drawButton().disabled).toBe(true)
		expect(
			(document.querySelector('[data-testid="tools.select"]') as HTMLButtonElement).disabled
		).toBe(false)

		pressD()
		expect(editor.getCurrentToolId()).toBe('select')
	})

	it('leaves the current tool for select when its permission is rejected', async () => {
		const { editor } = await renderTldrawComponentWithEditor(
			(onMount) => <Tldraw onMount={onMount} />,
			{ waitForPatterns: false }
		)
		act(() => {
			editor.setCurrentTool('draw')
		})
		let removeHandler = () => {}
		act(() => {
			removeHandler = editor.registerPermissionHandler('create-shapes', (data) =>
				data?.shapes.every((s) => s.type === 'draw') ? false : true
			)
		})
		expect(editor.getCurrentToolId()).toBe('select')

		// Only the current tool's item counts: the geo tool stays while rectangles are allowed
		act(() => {
			removeHandler()
			editor.setCurrentTool('geo')
			editor.registerPermissionHandler('create-shapes', (data) =>
				data?.shapes.every((s) => s.type === 'draw') ? false : true
			)
		})
		expect(editor.getCurrentToolId()).toBe('geo')
	})

	it('disables only the tools whose shape type create-shapes rejects', async () => {
		const { editor } = await renderTldrawComponentWithEditor(
			(onMount) => <Tldraw onMount={onMount} />,
			{
				waitForPatterns: false,
			}
		)
		act(() => {
			editor.registerPermissionHandler('create-shapes', (data) =>
				data?.shapes.every((shape) => shape.type !== 'geo' || shape.props?.geo !== 'rectangle')
			)
		})
		const button = (tool: string) =>
			document.querySelector(`[data-testid="tools.${tool}"]`) as HTMLButtonElement
		expect([button('rectangle').disabled, button('draw').disabled]).toEqual([true, false])
	})

	it('disables the media tool and action while images or videos are rejected', async () => {
		let actions: TLUiActionsContextType = {}
		function ActionCapturer() {
			const a = useActions()
			useEffect(() => {
				actions = a
			}, [a])
			return null
		}
		const { editor } = await renderTldrawComponentWithEditor(
			(onMount) => (
				<Tldraw onMount={onMount}>
					<ActionCapturer />
				</Tldraw>
			),
			{ waitForPatterns: false }
		)
		const media = () => ({
			tool: (document.querySelector('[data-testid="tools.asset"]') as HTMLButtonElement).disabled,
			action: getActionState(editor, actions['insert-media']).enabled,
		})
		expect(media()).toEqual({ tool: false, action: true })
		act(() => {
			editor.registerPermissionHandler('create-shapes', (data) =>
				data?.shapes.every((shape) => shape.type !== 'video')
			)
		})
		expect(media()).toEqual({ tool: true, action: false })
	})

	it('does not drag a shape out of the toolbar without create-shapes', async () => {
		const { editor } = await renderTldrawComponentWithEditor(
			(onMount) => <Tldraw onMount={onMount} />,
			{
				waitForPatterns: false,
			}
		)
		editor.registerPermissionHandler('create-shapes', () => false)
		onDragFromToolbarToCreateShape(editor, editor.inputs as any, {
			createShape: (shapeId) => editor.createShape({ id: shapeId, type: 'geo' }),
		})
		expect(editor.getCurrentPageShapeIds().size).toBe(0)
	})
})
