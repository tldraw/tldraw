import { createShapeId } from '@tldraw/editor'
import { TestEditor } from '../TestEditor'

let editor: TestEditor

const ids = {
	lockedShapeA: createShapeId('boxA'),
	unlockedShapeA: createShapeId('boxB'),
	unlockedShapeB: createShapeId('boxC'),
	lockedShapeB: createShapeId('boxD'),
	lockedGroup: createShapeId('lockedGroup'),
	groupedBoxA: createShapeId('grouppedBoxA'),
	groupedBoxB: createShapeId('grouppedBoxB'),
	lockedFrame: createShapeId('lockedFrame'),
}

beforeEach(() => {
	editor = new TestEditor()
	editor.selectAll()
	editor.deleteShapes(editor.getSelectedShapeIds())
	editor.createShapes([
		{
			id: ids.lockedShapeA,
			type: 'geo',
			x: 0,
			y: 0,
			isLocked: true,
		},
		{
			id: ids.lockedShapeB,
			type: 'geo',
			x: 100,
			y: 100,
			isLocked: true,
		},
		{
			id: ids.unlockedShapeA,
			type: 'geo',
			x: 200,
			y: 200,
			isLocked: false,
		},
		{
			id: ids.unlockedShapeB,
			type: 'geo',
			x: 300,
			y: 300,
			isLocked: false,
		},
		{
			id: ids.lockedGroup,
			type: 'group',
			x: 800,
			y: 800,
			isLocked: true,
		},
		{
			id: ids.groupedBoxA,
			type: 'geo',
			x: 1000,
			y: 1000,
			parentId: ids.lockedGroup,
			isLocked: false,
		},
		{
			id: ids.groupedBoxB,
			type: 'geo',
			x: 1200,
			y: 1200,
			parentId: ids.lockedGroup,
			isLocked: false,
		},
		{
			id: ids.lockedFrame,
			type: 'frame',
			x: 1600,
			y: 1600,
			isLocked: true,
		},
	])
})

describe('Locking', () => {
	it('Can lock shapes', () => {
		editor.setSelectedShapes([ids.unlockedShapeA])
		editor.toggleLock(editor.getSelectedShapeIds())
		expect(editor.getShape(ids.unlockedShapeA)!.isLocked).toBe(true)
		// Locking deselects the shape
		expect(editor.getSelectedShapeIds()).toEqual([])
	})

	it('Locks and deselects a mixed selection of locked and unlocked shapes', () => {
		editor.run(() => editor.setSelectedShapes([ids.lockedShapeA, ids.unlockedShapeA]), {
			ignoreShapeLock: true,
		})
		editor.toggleLock(editor.getSelectedShapeIds())
		expect(
			[ids.lockedShapeA, ids.unlockedShapeA].map((id) => editor.getShape(id)!.isLocked)
		).toStrictEqual([true, true])
		expect(editor.getSelectedShapeIds()).toEqual([])
	})
})

describe('Locked shapes', () => {
	it('Cannot be deleted', () => {
		const numberOfShapesBefore = editor.getCurrentPageShapes().length
		editor.deleteShapes([ids.lockedShapeA])
		expect(editor.getCurrentPageShapes().length).toBe(numberOfShapesBefore)
	})

	it('Cannot be changed', () => {
		const xBefore = editor.getShape(ids.lockedShapeA)!.x
		editor.updateShapes([{ id: ids.lockedShapeA, type: 'geo', x: 100 }])
		expect(editor.getShape(ids.lockedShapeA)!.x).toBe(xBefore)
	})

	it('Cannot be moved', () => {
		const shape = editor.getShape(ids.lockedShapeA)
		editor.pointerDown(150, 150, { target: 'shape', shape })
		editor.expectToBeIn('select.pointing_canvas')

		editor.pointerMove(10, 10)
		editor.expectToBeIn('select.brushing')

		editor.pointerUp()
		editor.expectToBeIn('select.idle')
		expect(editor.getShape(ids.lockedShapeA)).toEqual(shape)
	})

	it('Cannot be selected with select all', () => {
		editor.selectAll()
		expect(editor.getSelectedShapeIds()).toEqual([ids.unlockedShapeA, ids.unlockedShapeB])
	})

	it('Cannot be selected by clicking', () => {
		const shape = editor.getShape(ids.lockedShapeA)!

		editor
			.pointerDown(10, 10, { target: 'shape', shape })
			.expectToBeIn('select.pointing_canvas')
			.pointerUp()
			.expectToBeIn('select.idle')
		expect(editor.getSelectedShapeIds()).not.toContain(shape.id)
	})

	it('Cannot be edited', () => {
		const shape = editor.getShape(ids.lockedShapeA)!
		const shapeCount = editor.getCurrentPageShapes().length

		// We create a new shape and we edit that one
		editor.doubleClick(10, 10, { target: 'shape', shape }).expectToBeIn('select.editing_shape')
		expect(editor.getCurrentPageShapes().length).toBe(shapeCount + 1)
		expect(editor.getSelectedShapeIds()).not.toContain(shape.id)
	})

	it('Cannot be grouped', () => {
		const shapeCount = editor.getCurrentPageShapes().length
		const parentBefore = editor.getShape(ids.lockedShapeA)!.parentId

		editor.groupShapes([ids.lockedShapeA, ids.unlockedShapeA, ids.unlockedShapeB])
		expect(editor.getCurrentPageShapes().length).toBe(shapeCount + 1)

		const parentAfter = editor.getShape(ids.lockedShapeA)!.parentId
		expect(parentAfter).toBe(parentBefore)
	})
})

describe('Children of locked shapes', () => {
	it('Can be selected with select all', () => {
		editor.select(ids.groupedBoxA)
		editor.selectAll()
		expect(editor.getSelectedShapeIds()).toEqual([ids.groupedBoxA, ids.groupedBoxB])
	})

	it('Cannot be grouped, without throwing', () => {
		const shapeCount = editor.getCurrentPageShapes().length

		expect(() => editor.groupShapes([ids.groupedBoxA, ids.groupedBoxB])).not.toThrow()
		expect(editor.getCurrentPageShapes().length).toBe(shapeCount)
		expect(editor.getShape(ids.groupedBoxA)!.parentId).toBe(ids.lockedGroup)
	})

	it('Cannot be deleted', () => {
		const shapeCount = editor.getCurrentPageShapes().length
		editor.deleteShapes([ids.groupedBoxA])
		expect(editor.getCurrentPageShapes().length).toBe(shapeCount)
		expect(editor.getShape(ids.groupedBoxA)).toBeDefined()
	})

	it('Cannot be duplicated', () => {
		const shapeCount = editor.getCurrentPageShapes().length
		editor.duplicateShapes([ids.groupedBoxA])
		expect(editor.getCurrentPageShapes().length).toBe(shapeCount)
	})

	it('Cannot be ungrouped', () => {
		const innerGroup = createShapeId('innerGroup')
		editor.createShapes([
			{ id: innerGroup, type: 'group', parentId: ids.lockedGroup },
			{ id: createShapeId('innerBox'), type: 'geo', parentId: innerGroup, x: 1000, y: 1000 },
		])
		expect(editor.getShape(innerGroup)).toBeDefined()

		editor.ungroupShapes([innerGroup])
		expect(editor.getShape(innerGroup)).toBeDefined()
		expect(editor.getShape(createShapeId('innerBox'))!.parentId).toBe(innerGroup)
	})

	it('Can be deleted, duplicated and grouped when forced', () => {
		editor.run(
			() => {
				const shapeCount = editor.getCurrentPageShapes().length
				editor.duplicateShapes([ids.groupedBoxA])
				expect(editor.getCurrentPageShapes().length).toBe(shapeCount + 1)

				editor.groupShapes([ids.groupedBoxA, ids.groupedBoxB])
				expect(editor.getShape(ids.groupedBoxA)!.parentId).not.toBe(ids.lockedGroup)
				expect(editor.getCurrentPageShapes().length).toBe(shapeCount + 2)

				editor.deleteShapes([ids.groupedBoxA])
				expect(editor.getShape(ids.groupedBoxA)).toBeUndefined()
			},
			{ ignoreShapeLock: true }
		)
	})
})

describe('Unlocking', () => {
	it('Can unlock shapes', () => {
		editor.setSelectedShapes([ids.lockedShapeA, ids.lockedShapeB])
		const getLockedStatus = () =>
			[ids.lockedShapeA, ids.lockedShapeB].map((id) => editor.getShape(id)!.isLocked)
		expect(getLockedStatus()).toStrictEqual([true, true])
		editor.toggleLock(editor.getSelectedShapeIds())
		expect(getLockedStatus()).toStrictEqual([false, false])
	})
})

describe('When forced', () => {
	it('Can be deleted', () => {
		editor.run(
			() => {
				const numberOfShapesBefore = editor.getCurrentPageShapes().length
				editor.deleteShapes([ids.lockedShapeA])
				expect(editor.getCurrentPageShapes().length).toBe(numberOfShapesBefore - 1)
			},
			{ ignoreShapeLock: true }
		)
	})

	it('Can be changed', () => {
		editor.run(
			() => {
				editor.updateShapes([{ id: ids.lockedShapeA, type: 'geo', x: 100 }])
				expect(editor.getShape(ids.lockedShapeA)!.x).toBe(100)
			},
			{ ignoreShapeLock: true }
		)
	})

	it('Can be grouped / ungrouped', () => {
		editor.run(
			() => {
				const shapeCount = editor.getCurrentPageShapes().length
				editor.groupShapes([ids.lockedShapeA, ids.unlockedShapeA, ids.unlockedShapeB])
				expect(editor.getCurrentPageShapes().length).toBe(shapeCount + 1)
				expect(editor.getShape(ids.lockedShapeA)!.parentId).not.toBe(editor.getCurrentPageId())
			},
			{ ignoreShapeLock: true }
		)
	})

	it('Cannot be moved', () => {
		editor.run(
			() => {
				const shape = editor.getShape(ids.lockedShapeA)
				editor.pointerDown(150, 150, { target: 'shape', shape })
				editor.expectToBeIn('select.pointing_canvas')

				editor.pointerMove(10, 10)
				editor.expectToBeIn('select.brushing')

				editor.pointerUp()
				editor.expectToBeIn('select.idle')
				expect(editor.getShape(ids.lockedShapeA)).toEqual(shape)
			},
			{ ignoreShapeLock: true }
		)
	})

	it('Can be selected with select all', () => {
		editor.run(
			() => {
				editor.selectAll()
				expect(editor.getSelectedShapeIds()).toEqual([ids.unlockedShapeA, ids.unlockedShapeB])
			},
			{ ignoreShapeLock: true }
		)
	})

	it('Cannot be selected by clicking', () => {
		editor.run(
			() => {
				const shape = editor.getShape(ids.lockedShapeA)!

				editor
					.pointerDown(10, 10, { target: 'shape', shape })
					.expectToBeIn('select.pointing_canvas')
					.pointerUp()
					.expectToBeIn('select.idle')
				expect(editor.getSelectedShapeIds()).not.toContain(shape.id)
			},
			{ ignoreShapeLock: true }
		)
	})

	it('Cannot be edited', () => {
		editor.run(
			() => {
				const shape = editor.getShape(ids.lockedShapeA)!
				const shapeCount = editor.getCurrentPageShapes().length

				// We create a new shape and we edit that one
				editor.doubleClick(10, 10, { target: 'shape', shape }).expectToBeIn('select.editing_shape')
				expect(editor.getCurrentPageShapes().length).toBe(shapeCount + 1)
				expect(editor.getSelectedShapeIds()).not.toContain(shape.id)
			},
			{ ignoreShapeLock: true }
		)
	})
})

it('does not update a locked shape, even if spreading in a full shape', () => {
	const myShapeId = createShapeId()
	editor.createShape({ id: myShapeId, type: 'geo', isLocked: true })
	const myLockedShape = editor.getShape(myShapeId)!
	// include the `isLocked` property, but don't change it
	editor.updateShape({ ...myLockedShape, x: 100 })
	expect(editor.getShape(myShapeId)).toMatchObject(myLockedShape)
})

it('works when forced', () => {
	const myShapeId = createShapeId()
	editor.createShape({ id: myShapeId, type: 'geo', isLocked: true })
	const myLockedShape = editor.getShape(myShapeId)!

	// no change from update
	editor.updateShape({ ...myLockedShape, x: 100 })
	expect(editor.getShape(myShapeId)).toMatchObject(myLockedShape)

	// no change from delete
	editor.deleteShapes([myLockedShape])
	expect(editor.getShape(myShapeId)).toMatchObject(myLockedShape)

	// update works
	editor.run(
		() => {
			editor.updateShape({ ...myLockedShape, x: 100 })
		},
		{ ignoreShapeLock: true }
	)
	expect(editor.getShape(myShapeId)).toMatchObject({ ...myLockedShape, x: 100 })

	// delete works
	editor.run(
		() => {
			editor.deleteShapes([myLockedShape])
		},
		{ ignoreShapeLock: true }
	)
	expect(editor.getShape(myShapeId)).toBeUndefined()
})

describe('When the selectLockedShapes option is enabled', () => {
	let lockEditor: TestEditor

	beforeEach(() => {
		lockEditor = new TestEditor({ options: { selectLockedShapes: true } })
		lockEditor.createShapes([
			{
				id: ids.lockedShapeA,
				type: 'geo',
				x: 0,
				y: 0,
				isLocked: true,
				props: { fill: 'solid' },
			},
			{ id: ids.unlockedShapeA, type: 'geo', x: 200, y: 200, isLocked: false },
		])
	})

	it('Can be selected by clicking', () => {
		const shape = lockEditor.getShape(ids.lockedShapeA)!

		lockEditor
			.pointerDown(10, 10, { target: 'shape', shape })
			.expectToBeIn('select.pointing_shape')
			.pointerUp()
			.expectToBeIn('select.idle')
		expect(lockEditor.getSelectedShapeIds()).toEqual([ids.lockedShapeA])
	})

	it('Can be selected by left-clicking on the canvas over the shape', () => {
		lockEditor
			.pointerDown(10, 10, { target: 'canvas' })
			.expectToBeIn('select.pointing_shape')
			.pointerUp()
			.expectToBeIn('select.idle')
		expect(lockEditor.getSelectedShapeIds()).toEqual([ids.lockedShapeA])
	})

	it('Can be selected by brushing', () => {
		lockEditor
			.pointerDown(-10, -10, { target: 'canvas' })
			.pointerMove(250, 250)
			.expectToBeIn('select.brushing')
			.pointerUp()
		expect(lockEditor.getSelectedShapeIds()).toEqual(
			expect.arrayContaining([ids.lockedShapeA, ids.unlockedShapeA])
		)
	})

	it('Still cannot be moved or mutated while selected', () => {
		const shape = lockEditor.getShape(ids.lockedShapeA)!
		const xBefore = shape.x

		lockEditor.pointerDown(10, 10, { target: 'shape', shape }).pointerMove(50, 50).pointerUp()

		expect(lockEditor.getShape(ids.lockedShapeA)!.x).toBe(xBefore)
	})

	it('Still cannot be deleted via deleteShapes', () => {
		lockEditor.deleteShapes([ids.lockedShapeA])
		expect(lockEditor.getShape(ids.lockedShapeA)).not.toBeUndefined()
	})
})

describe('Children of locked shapes', () => {
	const framedBox = createShapeId('framedBox')

	beforeEach(() => {
		editor.createShape({
			id: framedBox,
			type: 'geo',
			x: 10,
			y: 10,
			parentId: ids.lockedFrame,
			isLocked: false,
		})
	})

	it('Cannot be deleted', () => {
		editor.deleteShapes([framedBox, ids.groupedBoxA])
		expect(editor.getShape(framedBox)).toBeDefined()
		expect(editor.getShape(ids.groupedBoxA)).toBeDefined()
	})

	it('Cannot be deleted when selected via the context menu path', () => {
		// Right-clicking a child of a locked frame selects it so the context menu can show it
		editor.setSelectedShapes([framedBox])
		editor.deleteShapes(editor.getSelectedShapeIds())
		expect(editor.getShape(framedBox)).toBeDefined()
	})

	it('Cannot be duplicated', () => {
		const shapeCount = editor.getCurrentPageShapes().length
		editor.duplicateShapes([framedBox, ids.groupedBoxA])
		expect(editor.getCurrentPageShapes().length).toBe(shapeCount)
	})

	it('Cannot be grouped', () => {
		const shapeCount = editor.getCurrentPageShapes().length
		editor.groupShapes([framedBox, ids.unlockedShapeA, ids.unlockedShapeB])
		expect(editor.getCurrentPageShapes().length).toBe(shapeCount + 1)
		expect(editor.getShape(framedBox)!.parentId).toBe(ids.lockedFrame)
	})

	it('Can be selected with select all, but the selection cannot be deleted', () => {
		// Selecting inside a locked frame is allowed; mutating is not
		editor.setSelectedShapes([framedBox])
		editor.selectAll()
		expect(editor.getSelectedShapeIds()).toEqual([framedBox])
		editor.deleteShapes(editor.getSelectedShapeIds())
		expect(editor.getShape(framedBox)).toBeDefined()
	})

	it('Can be deleted when forced', () => {
		editor.run(
			() => {
				editor.deleteShapes([framedBox])
				expect(editor.getShape(framedBox)).toBeUndefined()
			},
			{ ignoreShapeLock: true }
		)
	})
})
