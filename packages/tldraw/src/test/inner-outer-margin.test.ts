import { TLArrowShape, createShapeId } from '@tldraw/editor'
import { getArrowBindings } from '../lib/shapes/arrow/shared'
import { TestEditor } from './TestEditor'

let editor: TestEditor

const ids = {
	solidShape: createShapeId('solidShape'),
	hollowShape: createShapeId('hollowShape'),
	arrow: createShapeId('arrow'),
}

const _arrow = () => editor.getOnlySelectedShape() as TLArrowShape

beforeEach(() => {
	editor = new TestEditor()
})

describe('Inner/Outer Margin Shape Detection', () => {
	describe('getShapeAtPoint with inner/outer margins', () => {
		beforeEach(() => {
			// Create a solid filled shape
			editor.createShape({
				id: ids.solidShape,
				type: 'geo',
				x: 100,
				y: 100,
				props: {
					w: 100,
					h: 100,
					fill: 'solid',
				},
			})

			// Create a hollow shape on top (same position, smaller size)
			editor.createShape({
				id: ids.hollowShape,
				type: 'geo',
				x: 125,
				y: 125,
				props: {
					w: 50,
					h: 50,
					// No fill property - defaults to 'none' (hollow)
				},
			})
		})

		it('distinguishes inner and outer margins six pixels from a hollow edge', () => {
			const hit = (x: number, margin: [number, number] | number) =>
				editor.getShapeAtPoint({ x, y: 150 }, { margin, hitInside: true })?.id
			expect(hit(131, [8, 4])).toBe(ids.hollowShape)
			expect(hit(119, [8, 4])).toBe(ids.solidShape)
			expect(hit(131, [4, 8])).toBe(ids.solidShape)
			expect(hit(119, [4, 8])).toBe(ids.hollowShape)
			expect(hit(119, 8)).toBe(ids.hollowShape)
		})

		it('should respect hitInside option for hollow shapes', () => {
			const point = { x: 131, y: 150 }

			// Without hitInside, should not hit hollow shape
			const noHitInsideHit = editor.getShapeAtPoint(point, {
				margin: [8, 0],
			})
			expect(noHitInsideHit?.id).toBe(ids.solidShape)

			// With hitInside, should be able to hit hollow shape
			const withHitInsideHit = editor.getShapeAtPoint(point, {
				hitInside: true,
				margin: [8, 0],
			})
			expect(withHitInsideHit?.id).toBe(ids.hollowShape)
		})

		it('should handle edge cases correctly', () => {
			// Test point exactly on the edge of hollow shape
			const edgePoint = { x: 125, y: 150 }

			const edgeHit = editor.getShapeAtPoint(edgePoint, {
				hitInside: true,
				margin: [8, 8],
			})
			expect(edgeHit?.id).toBe(ids.hollowShape)
			expect(
				editor.getShapeAtPoint({ x: 116, y: 150 }, { hitInside: true, margin: [8, 8] })?.id
			).toBe(ids.solidShape)
		})
	})

	describe('Arrow binding with inner/outer margins', () => {
		beforeEach(() => {
			// Create a solid filled shape
			editor.createShape({
				id: ids.solidShape,
				type: 'geo',
				x: 100,
				y: 100,
				props: {
					w: 100,
					h: 100,
					fill: 'solid',
				},
			})

			// Create a hollow shape on top (same position, smaller size)
			editor.createShape({
				id: ids.hollowShape,
				type: 'geo',
				x: 125,
				y: 125,
				props: {
					w: 50,
					h: 50,
					// No fill property - defaults to 'none' (hollow)
				},
			})
		})

		it('switches the arrow binding from the hollow margin to the underlying solid shape', () => {
			editor.setCurrentTool('arrow').pointerDown(50, 150).pointerMove(131, 150)
			expect(getArrowBindings(editor, _arrow()).end?.toId).toBe(ids.hollowShape)
			editor.pointerMove(150, 150).pointerUp()
			expect(getArrowBindings(editor, _arrow()).end?.toId).toBe(ids.solidShape)
		})

		it('should bind to solid shape when no hollow shape is present', () => {
			// Remove the hollow shape
			editor.deleteShape(ids.hollowShape)

			editor.setCurrentTool('arrow')

			// Start arrow outside shape
			editor.pointerDown(50, 150)

			// Move to center of solid shape
			editor.pointerMove(150, 150)
			editor.pointerUp()

			const createdArrow = editor
				.getCurrentPageShapes()
				.find((s) => s.type === 'arrow') as TLArrowShape
			expect(createdArrow).toBeDefined()

			const arrowBindings = getArrowBindings(editor, createdArrow)
			expect(arrowBindings.end).toBeDefined()
			expect(arrowBindings.end?.toId).toBe(ids.solidShape)
		})
	})

	describe('Complex overlapping scenarios', () => {
		it('should handle multiple overlapping shapes correctly', () => {
			// Create multiple shapes with different fill states
			editor.createShape({
				id: ids.solidShape,
				type: 'geo',
				x: 100,
				y: 100,
				props: {
					w: 100,
					h: 100,
					fill: 'solid',
				},
			})

			editor.createShape({
				id: ids.hollowShape,
				type: 'geo',
				x: 125,
				y: 125,
				props: {
					w: 50,
					h: 50,
					// No fill property - defaults to 'none' (hollow)
				},
			})

			// Create another hollow shape
			const hollowShape2 = createShapeId('hollowShape2')
			editor.createShape({
				id: hollowShape2,
				type: 'geo',
				x: 140,
				y: 140,
				props: {
					w: 30,
					h: 30,
					// No fill property - defaults to 'none' (hollow)
				},
			})

			// Test point in the innermost hollow shape
			const point = { x: 155, y: 155 }

			const hit = editor.getShapeAtPoint(point, {
				hitInside: true,
				margin: [8, 8],
			})
			expect(hit?.id).toBe(ids.solidShape)
			expect(
				editor.getShapeAtPoint({ x: 140, y: 150 }, { hitInside: true, margin: [8, 8] })?.id
			).toBe(hollowShape2)
		})

		it('should handle shapes with different geometries', () => {
			// Create a solid rectangle
			editor.createShape({
				id: ids.solidShape,
				type: 'geo',
				x: 100,
				y: 100,
				props: {
					w: 100,
					h: 100,
					fill: 'solid',
				},
			})

			// Create a hollow circle on top
			editor.createShape({
				id: ids.hollowShape,
				type: 'geo',
				x: 125,
				y: 125,
				props: {
					w: 50,
					h: 50,
					geo: 'ellipse',
					// No fill property - defaults to 'none' (hollow)
				},
			})

			// Test point inside the circle
			const point = { x: 150, y: 150 }

			const hit = editor.getShapeAtPoint(point, {
				hitInside: true,
				margin: [8, 8],
			})
			expect(hit?.id).toBe(ids.solidShape)
			expect(
				editor.getShapeAtPoint({ x: 125, y: 150 }, { hitInside: true, margin: [8, 8] })?.id
			).toBe(ids.hollowShape)
		})
	})

	describe('Regression tests for the original bug', () => {
		it('should support binding to hollow shapes when overlapping solid shapes', () => {
			// Create a solid shape
			editor.createShape({
				id: ids.solidShape,
				type: 'geo',
				x: 100,
				y: 100,
				props: {
					w: 100,
					h: 100,
					fill: 'solid',
				},
			})

			// Create a hollow shape on top
			editor.createShape({
				id: ids.hollowShape,
				type: 'geo',
				x: 125,
				y: 125,
				props: {
					w: 50,
					h: 50,
					// No fill property - defaults to 'none' (hollow)
				},
			})

			// Test that we can detect both shapes
			const point = { x: 150, y: 150 }

			// Should be able to hit the solid shape without hitInside
			const solidHit = editor.getShapeAtPoint(point)
			expect(solidHit?.id).toBe(ids.solidShape)

			editor.setCurrentTool('arrow').pointerDown(50, 150).pointerMove(131, 150).pointerUp()
			expect(getArrowBindings(editor, _arrow()).end?.toId).toBe(ids.hollowShape)
		})
	})
})
