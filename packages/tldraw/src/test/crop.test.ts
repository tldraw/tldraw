import { T, TLImageShape, Vec, createShapeId } from '@tldraw/editor'
import {
	applyImageAspectRatio,
	ASPECT_RATIO_OPTIONS,
	getCropBox,
	getCroppedImageDataForAspectRatio,
	getCroppedImageDataForReplacedImage,
	getCroppedImageDataWhenZooming,
	isImageAspectRatioChecked,
	MAX_ZOOM,
	MIN_CROP_SIZE,
} from '../lib/shapes/shared/crop'
import { TestEditor } from './TestEditor'

let editor: TestEditor
let shape: TLImageShape
const initialSize = { w: 100, h: 100 }
const initialCrop = {
	topLeft: { x: 0, y: 0 },
	bottomRight: { x: 1, y: 1 },
}

beforeEach(() => {
	editor = new TestEditor()
	const id = createShapeId() as TLImageShape['id']
	editor.createShapes([
		{
			id,
			type: 'image',
			x: 100,
			y: 100,
			props: {
				...initialSize,
				crop: initialCrop,
			},
		},
	])
	shape = editor.getShape<TLImageShape>(id)!
})

afterEach(() => {
	editor?.dispose()
})

describe('Crop box', () => {
	it('Crops from the top left', () => {
		const results = getCropBox(shape, {
			handle: 'top_left',
			change: new Vec(10, 20),
			crop: initialCrop,
			uncroppedSize: initialSize,
			initialShape: shape,
		})
		expect(results).toMatchObject({
			x: 110,
			y: 120,
			props: {
				w: 90,
				h: 80,
				crop: {
					topLeft: { x: 0.1, y: 0.2 },
					bottomRight: { x: 1, y: 1 },
				},
			},
		})
	})

	it('Crops from the top right', () => {
		const results = getCropBox(shape, {
			handle: 'top_right',
			change: new Vec(-10, 20),
			crop: initialCrop,
			uncroppedSize: initialSize,
			initialShape: shape,
		})
		expect(results).toMatchObject({
			x: 100,
			y: 120,
			props: {
				w: 90,
				h: 80,
				crop: {
					topLeft: { x: 0, y: 0.2 },
					bottomRight: { x: 0.9, y: 1 },
				},
			},
		})
	})

	it('Crops from the bottom right', () => {
		const results = getCropBox(shape, {
			handle: 'bottom_right',
			change: new Vec(-10, -20),
			crop: initialCrop,
			uncroppedSize: initialSize,
			initialShape: shape,
		})
		expect(results).toMatchObject({
			x: 100,
			y: 100,
			props: {
				w: 90,
				h: 80,
				crop: {
					topLeft: { x: 0, y: 0 },
					bottomRight: { x: 0.9, y: 0.8 },
				},
			},
		})
	})

	it('Crops from the bottom left', () => {
		const results = getCropBox(shape, {
			handle: 'bottom_left',
			change: new Vec(10, -20),
			crop: initialCrop,
			uncroppedSize: initialSize,
			initialShape: shape,
		})
		expect(results).toMatchObject({
			x: 110,
			y: 100,
			props: {
				w: 90,
				h: 80,
				crop: {
					topLeft: { x: 0.1, y: 0 },
					bottomRight: { x: 1, y: 0.8 },
				},
			},
		})
	})

	it('Crop returns undefined when the crop does not change', () => {
		const results = getCropBox(shape, {
			handle: 'top_left',
			change: new Vec(-10, 0),
			crop: initialCrop,
			uncroppedSize: initialSize,
			initialShape: shape,
		})
		expect(results).toBeUndefined()
	})

	it('Crop returns undefined if existing width and height is already less than minWidth and minHeight', () => {
		const results = getCropBox(
			shape,
			{
				handle: 'top_left',
				change: new Vec(10, 20),
				crop: initialCrop,
				uncroppedSize: initialSize,
				initialShape: shape,
			},
			{
				minWidth: 110,
				minHeight: 110,
			}
		)
		expect(results).toBeUndefined()
	})
})

describe('getCroppedImageDataWhenZooming', () => {
	it('maintains the aspect ratio when zooming', () => {
		const imageShape: TLImageShape = {
			...shape,
			props: {
				...shape.props,
				w: 100,
				h: 50, // 2:1 aspect ratio
				crop: {
					topLeft: { x: 0, y: 0 },
					bottomRight: { x: 1, y: 1 },
				},
			},
		}

		const result = getCroppedImageDataWhenZooming(0.5, imageShape)

		// Check that aspect ratio is preserved
		expect(result.w / result.h).toBeCloseTo(2, 5)

		// Check that crop dimensions are correct
		const cropWidth = result.crop.bottomRight.x - result.crop.topLeft.x
		const cropHeight = result.crop.bottomRight.y - result.crop.topLeft.y
		expect(cropWidth / cropHeight).toBe(1)
	})

	it('maintains the aspect ratio of a non-default crop when zooming', () => {
		const imageShape: TLImageShape = {
			...shape,
			props: {
				...shape.props,
				w: 80,
				h: 80, // 1:1 original image
				crop: {
					// 2:1 crop aspect ratio
					topLeft: { x: 0.25, y: 0.375 },
					bottomRight: { x: 0.75, y: 0.625 },
				},
			},
		}

		const result = getCroppedImageDataWhenZooming(0.5, imageShape)

		// Check that the crop aspect ratio is preserved (2:1)
		const cropWidth = result.crop.bottomRight.x - result.crop.topLeft.x
		const cropHeight = result.crop.bottomRight.y - result.crop.topLeft.y
		expect(cropWidth / cropHeight).toBeCloseTo(2, 5)
		expect(result.w / result.h).toBe(1)
	})

	it('applies zoom scaling (max 3x)', () => {
		const imageShape: TLImageShape = {
			...shape,
			props: {
				...shape.props,
				w: 100,
				h: 100,
				crop: {
					topLeft: { x: 0, y: 0 },
					bottomRight: { x: 1, y: 1 },
				},
			},
		}

		// Zoom to 100% (max zoom)
		const result = getCroppedImageDataWhenZooming(1, imageShape)

		// At max zoom, the crop window should be smaller
		const cropWidth = result.crop.bottomRight.x - result.crop.topLeft.x
		const cropHeight = result.crop.bottomRight.y - result.crop.topLeft.y
		expect(cropWidth).toBeCloseTo(0.33, 2)
		expect(cropHeight).toBeCloseTo(0.33, 2)

		expect(result.w).toBeCloseTo(99.99, 1)
		expect(result.h).toBeCloseTo(99.99, 1)
	})

	it('applies custom maxZoom scaling', () => {
		const imageShape: TLImageShape = {
			...shape,
			props: {
				...shape.props,
				w: 100,
				h: 100,
				crop: {
					topLeft: { x: 0, y: 0 },
					bottomRight: { x: 1, y: 1 },
				},
			},
		}

		// Apply zoom with a custom maxZoom of 2x
		const result = getCroppedImageDataWhenZooming(0.75, imageShape, 0.8)

		// Verify that the crop dimensions respect the custom maxZoom
		const cropWidth = result.crop.bottomRight.x - result.crop.topLeft.x
		const cropHeight = result.crop.bottomRight.y - result.crop.topLeft.y
		expect(cropWidth).toBe(0.25)
		expect(cropHeight).toBe(0.25)

		expect(result.w).toBeCloseTo(74.99, 1)
		expect(result.h).toBeCloseTo(74.99, 1)
	})

	it('preserves circular crops', () => {
		const imageShape: TLImageShape = {
			...shape,
			props: {
				...shape.props,
				w: 100,
				h: 100,
				crop: {
					topLeft: { x: 0, y: 0 },
					bottomRight: { x: 1, y: 1 },
					isCircle: true,
				},
			},
		}

		const result = getCroppedImageDataWhenZooming(0.5, imageShape)

		// Verify that isCircle property is preserved
		expect(result.crop.isCircle).toBe(true)
	})

	it('preserves crop center when zooming with crop in bottom right quadrant', () => {
		// Create image with crop in bottom right quadrant
		const imageShape: TLImageShape = {
			...shape,
			props: {
				...shape.props,
				w: 100,
				h: 100,
				crop: {
					// Crop in bottom right quadrant
					topLeft: { x: 0.6, y: 0.6 },
					bottomRight: { x: 0.9, y: 0.9 },
				},
			},
		}

		// Calculate the center of the original crop
		const originalCropCenterX = (0.6 + 0.9) / 2
		const originalCropCenterY = (0.6 + 0.9) / 2

		// Apply zoom operation
		const result = getCroppedImageDataWhenZooming(0.5, imageShape)

		// Calculate center of the new crop
		const newCropCenterX = (result.crop.topLeft.x + result.crop.bottomRight.x) / 2
		const newCropCenterY = (result.crop.topLeft.y + result.crop.bottomRight.y) / 2

		// Center should be preserved
		expect(newCropCenterX).toBeCloseTo(originalCropCenterX, 5)
		expect(newCropCenterY).toBeCloseTo(originalCropCenterY, 5)
	})
})

describe('Circle crop preservation during resize', () => {
	it('preserves circle crop when resizing', () => {
		const circleShape: TLImageShape = {
			...shape,
			props: {
				...shape.props,
				w: 100,
				h: 100,
				crop: {
					topLeft: { x: 0.2, y: 0.2 },
					bottomRight: { x: 0.8, y: 0.8 },
					isCircle: true,
				},
			},
		}

		const results = getCropBox(circleShape, {
			handle: 'bottom_right',
			change: new Vec(-10, -15),
			crop: circleShape.props.crop!,
			uncroppedSize: initialSize,
			initialShape: circleShape,
			aspectRatioLocked: false,
		})

		expect(results?.props.crop?.isCircle).toBe(true)
	})

	it('preserves an explicit isCircle=false during resize', () => {
		const circleShape: TLImageShape = {
			...shape,
			props: {
				...shape.props,
				w: 100,
				h: 100,
				crop: {
					topLeft: { x: 0.2, y: 0.2 },
					bottomRight: { x: 0.8, y: 0.8 },
					isCircle: false,
				},
			},
		}

		const results = getCropBox(circleShape, {
			handle: 'bottom_right',
			change: new Vec(-10, -15),
			crop: circleShape.props.crop!,
			uncroppedSize: initialSize,
			initialShape: circleShape,
			aspectRatioLocked: false,
		})

		expect(results?.props.crop?.isCircle).toBe(false)
	})

	it('does not add isCircle when input crop has no isCircle property', () => {
		const cropWithoutCircle = {
			topLeft: { x: 0.2, y: 0.2 },
			bottomRight: { x: 0.8, y: 0.8 },
		}

		const results = getCropBox(shape, {
			handle: 'bottom_right',
			change: new Vec(-10, -15),
			crop: cropWithoutCircle,
			uncroppedSize: initialSize,
			initialShape: shape,
			aspectRatioLocked: false,
		})

		expect(results).toBeDefined()
		// isCircle should NOT be present on the result crop when it was not
		// present on the input crop. If it is present (even as undefined),
		// custom shape validators that don't include isCircle in their crop
		// schema will throw an "Unexpected property" validation error.
		expect('isCircle' in results!.props.crop!).toBe(false)
	})

	it('does not add isCircle when input crop has isCircle set to undefined', () => {
		const cropWithUndefinedCircle = {
			topLeft: { x: 0.2, y: 0.2 },
			bottomRight: { x: 0.8, y: 0.8 },
			isCircle: undefined,
		}

		const results = getCropBox(shape, {
			handle: 'top_left',
			change: new Vec(10, 10),
			crop: cropWithUndefinedCircle,
			uncroppedSize: initialSize,
			initialShape: shape,
			aspectRatioLocked: false,
		})

		expect(results).toBeDefined()
		// isCircle should NOT be present when it was undefined
		expect('isCircle' in results!.props.crop!).toBe(false)
	})

	it('result crop passes validation for a custom crop schema without isCircle', () => {
		// This test reproduces the actual bug from #7927: custom croppable shapes
		// that define their own crop validator without isCircle would crash when
		// getCropBox added `isCircle: undefined` to the result crop object.
		const vecValidator = T.object({ x: T.number, y: T.number })
		const customCropValidator = T.object({
			topLeft: vecValidator,
			bottomRight: vecValidator,
			// Note: no isCircle field — this is valid for custom shapes
		})

		const cropWithoutCircle = {
			topLeft: { x: 0.2, y: 0.2 },
			bottomRight: { x: 0.8, y: 0.8 },
		}

		const results = getCropBox(shape, {
			handle: 'bottom_right',
			change: new Vec(-10, -15),
			crop: cropWithoutCircle,
			uncroppedSize: initialSize,
			initialShape: shape,
			aspectRatioLocked: false,
		})

		// The result crop should pass validation against a custom crop schema
		// that does not include isCircle. Before the fix, this would throw
		// "Unexpected property" because isCircle was set to undefined.
		expect(() => customCropValidator.validate(results!.props.crop)).not.toThrow()
	})
})

describe('getCroppedImageDataForAspectRatio', () => {
	it('returns full image for original aspect ratio', () => {
		const imageShape: TLImageShape = {
			...shape,
			props: {
				...shape.props,
				w: 80,
				h: 100,
				crop: {
					topLeft: { x: 0.2, y: 0.1 },
					bottomRight: { x: 0.8, y: 0.9 },
				},
			},
		}

		const result = getCroppedImageDataForAspectRatio('original', imageShape)

		expect(result?.crop).toEqual({
			topLeft: { x: 0, y: 0 },
			bottomRight: { x: 1, y: 1 },
		})

		expect(result?.w).toBeCloseTo(133, 0)
		expect(result?.h).toBeCloseTo(125, 0)
	})

	it('creates perfect squares for square aspect ratio', () => {
		const imageShape: TLImageShape = {
			...shape,
			props: {
				...shape.props,
				w: 100,
				h: 50, // 2:1 aspect ratio
				crop: {
					topLeft: { x: 0, y: 0 },
					bottomRight: { x: 1, y: 1 },
				},
			},
		}

		const result = getCroppedImageDataForAspectRatio('square', imageShape)

		// Crop window should be square
		const aspectRatio = result.w / result.h
		expect(aspectRatio).toEqual(1)
	})

	it('creates circular crops for circle aspect ratio', () => {
		const imageShape: TLImageShape = {
			...shape,
			props: {
				...shape.props,
				w: 100,
				h: 80,
				crop: {
					topLeft: { x: 0, y: 0 },
					bottomRight: { x: 1, y: 1 },
				},
			},
		}

		const result = getCroppedImageDataForAspectRatio('circle', imageShape)

		// Should be marked as a circle
		expect(result?.crop.isCircle).toBe(true)

		// Crop window should be 1:1
		const aspectRatio = result.w / result.h
		expect(aspectRatio).toEqual(1)
	})

	it('applies landscape crop to a square image', () => {
		// Start with a square image (100x100)
		const squareImage: TLImageShape = {
			...shape,
			props: {
				...shape.props,
				w: 100,
				h: 100,
				crop: {
					// Default crop (full image)
					topLeft: { x: 0, y: 0 },
					bottomRight: { x: 1, y: 1 },
				},
			},
		}

		// Apply a landscape crop
		const result = getCroppedImageDataForAspectRatio('landscape', squareImage)

		// Should have 4:3 aspect ratio (landscape)
		expect((result?.w as number) / (result?.h as number)).toBeCloseTo(4 / 3, 5)

		// Should preserve the center of the image
		const cropCenterX = (result!.crop.topLeft.x + result!.crop.bottomRight.x) / 2
		const cropCenterY = (result!.crop.topLeft.y + result!.crop.bottomRight.y) / 2
		expect(cropCenterX).toBeCloseTo(0.5, 5)
		expect(cropCenterY).toBeCloseTo(0.5, 5)
	})

	it('applies portrait crop to a square image', () => {
		// Start with a square image (100x100)
		const squareImage: TLImageShape = {
			...shape,
			props: {
				...shape.props,
				w: 100,
				h: 100,
				crop: {
					// Default crop (full image)
					topLeft: { x: 0, y: 0 },
					bottomRight: { x: 1, y: 1 },
				},
			},
		}

		// Apply a portrait crop
		const result = getCroppedImageDataForAspectRatio('portrait', squareImage)

		// Should have 3:4 aspect ratio (portrait)
		expect((result?.w as number) / (result?.h as number)).toBeCloseTo(3 / 4, 5)

		// Should preserve the center of the image
		const cropCenterX = (result!.crop.topLeft.x + result!.crop.bottomRight.x) / 2
		const cropCenterY = (result!.crop.topLeft.y + result!.crop.bottomRight.y) / 2
		expect(cropCenterX).toBeCloseTo(0.5, 5)
		expect(cropCenterY).toBeCloseTo(0.5, 5)
	})

	it('preserves longest dimension when changing from circle to landscape aspect ratio', () => {
		// Start with a smaller circular crop on a larger image
		const imageWithCircleCrop: TLImageShape = {
			...shape,
			props: {
				...shape.props,
				w: 60, // Current displayed size
				h: 60,
				crop: {
					// Small circular crop in center, actual crop is 40x40 pixels of a 200x200 image
					topLeft: { x: 0.3, y: 0.3 },
					bottomRight: { x: 0.7, y: 0.7 },
					isCircle: true,
				},
			},
		}

		// The uncropped image would be 150x150 (60 / 0.4 = 150)
		// So the current crop represents 40x40 absolute pixels
		const result = getCroppedImageDataForAspectRatio('landscape', imageWithCircleCrop)

		// Should have 4:3 aspect ratio (landscape)
		expect((result?.w as number) / (result?.h as number)).toBeCloseTo(4 / 3, 5)

		// The longest dimension was 40 pixels (both width and height were equal)
		// For landscape (4:3), if we preserve 40 pixels as width: height = 40 * (3/4) = 30
		// If we preserve 40 pixels as height: width = 40 * (4/3) = 53.33
		// Since both current dimensions are equal, we should preserve the first one (width)
		// So we expect roughly: width preserved at ~40, height = 40 * (3/4) = 30

		// Calculate the actual crop dimensions in absolute pixels
		const cropWidth = (result!.crop.bottomRight.x - result!.crop.topLeft.x) * 150 // uncropped width
		const cropHeight = (result!.crop.bottomRight.y - result!.crop.topLeft.y) * 150 // uncropped height

		// The width should be preserved (approximately 60 pixels, the current crop width)
		expect(cropWidth).toBeCloseTo(60, 1)
		// The height should be adjusted to maintain 4:3 ratio
		expect(cropHeight).toBeCloseTo(60 * (3 / 4), 1)
	})

	it('preserves longest dimension when changing from wide rectangle to square', () => {
		// Start with a wide rectangular crop
		const imageWithWideCrop: TLImageShape = {
			...shape,
			props: {
				...shape.props,
				w: 120, // Current displayed size
				h: 60,
				crop: {
					// Wide crop: 80x40 pixels of a 100x100 image
					topLeft: { x: 0.1, y: 0.3 },
					bottomRight: { x: 0.9, y: 0.7 },
				},
			},
		}

		// The uncropped image would be 150x150 (120 / 0.8 = 150)
		// Current crop represents 120x60 absolute pixels (80% x 40% of 150x150)
		const result = getCroppedImageDataForAspectRatio('square', imageWithWideCrop)

		// Should have 1:1 aspect ratio (square)
		expect((result?.w as number) / (result?.h as number)).toBeCloseTo(1, 5)

		// The longest dimension was width (120 pixels), so it should be preserved
		// For square, both width and height should be 120 pixels

		// Calculate the actual crop dimensions in absolute pixels
		const cropWidth = (result!.crop.bottomRight.x - result!.crop.topLeft.x) * 150
		const cropHeight = (result!.crop.bottomRight.y - result!.crop.topLeft.y) * 150

		// Both should be equal to the preserved longest dimension
		expect(cropWidth).toBeCloseTo(120, 1)
		expect(cropHeight).toBeCloseTo(120, 1)
	})

	it('preserves longest dimension when changing from tall rectangle to wide rectangle', () => {
		// Start with a tall rectangular crop
		const imageWithTallCrop: TLImageShape = {
			...shape,
			props: {
				...shape.props,
				w: 40, // Current displayed size
				h: 100,
				crop: {
					// Tall crop: 0.3 x 0.75 relative dimensions (30% width, 75% height)
					topLeft: { x: 0.35, y: 0.125 },
					bottomRight: { x: 0.65, y: 0.875 },
				},
			},
		}

		// Calculate uncropped size: if 0.3 relative width = 40 pixels, then uncropped = 40/0.3 = 133.33
		// And if 0.75 relative height = 100 pixels, then uncropped = 100/0.75 = 133.33 ✓
		const uncroppedSize = 40 / 0.3 // 133.33

		// Current crop represents 40x100 absolute pixels
		const result = getCroppedImageDataForAspectRatio('wide', imageWithTallCrop)

		// Should have 16:9 aspect ratio (wide)
		expect((result?.w as number) / (result?.h as number)).toBeCloseTo(16 / 9, 5)

		// With the new zoom-level preserving logic, the function now tries to maintain
		// the current crop zoom level and adjusts dimensions accordingly.
		// The actual behavior may be different from the original expectation due to
		// zoom level preservation and boundary constraints.

		// Calculate the actual crop dimensions in absolute pixels
		const cropWidth = (result!.crop.bottomRight.x - result!.crop.topLeft.x) * uncroppedSize
		const cropHeight = (result!.crop.bottomRight.y - result!.crop.topLeft.y) * uncroppedSize

		// With zoom level preservation, the actual dimensions will be based on maintaining
		// the current zoom level while respecting the 16:9 aspect ratio
		expect(cropWidth).toBeCloseTo(100, 1) // Updated expectation based on new logic
		// Height adjusted to maintain 16:9 ratio
		expect(cropHeight).toBeCloseTo(100 * (9 / 16), 1)
	})
})

describe('Resizing crop box when not aspect-ratio locked', () => {
	it('Resizes from the top left corner', () => {
		const results = getCropBox(shape, {
			handle: 'top_left',
			change: new Vec(10, 20),
			crop: initialCrop,
			uncroppedSize: initialSize,
			initialShape: shape,
			aspectRatioLocked: false,
		})
		expect(results).toMatchObject({
			x: 110,
			y: 120,
			props: {
				w: 90,
				h: 80,
				crop: {
					topLeft: { x: 0.1, y: 0.2 },
					bottomRight: { x: 1, y: 1 },
				},
			},
		})
	})

	it('Resizes from the top right corner', () => {
		const results = getCropBox(shape, {
			handle: 'top_right',
			change: new Vec(-10, 20),
			crop: initialCrop,
			uncroppedSize: initialSize,
			initialShape: shape,
			aspectRatioLocked: false,
		})
		expect(results).toMatchObject({
			x: 100,
			y: 120,
			props: {
				w: 90,
				h: 80,
				crop: {
					topLeft: { x: 0, y: 0.2 },
					bottomRight: { x: 0.9, y: 1 },
				},
			},
		})
	})

	it('Resizes from the bottom right corner', () => {
		const results = getCropBox(shape, {
			handle: 'bottom_right',
			change: new Vec(-10, -20),
			crop: initialCrop,
			uncroppedSize: initialSize,
			initialShape: shape,
			aspectRatioLocked: false,
		})
		expect(results).toMatchObject({
			x: 100,
			y: 100,
			props: {
				w: 90,
				h: 80,
				crop: {
					topLeft: { x: 0, y: 0 },
					bottomRight: { x: 0.9, y: 0.8 },
				},
			},
		})
	})

	it('Resizes from the bottom left corner', () => {
		const results = getCropBox(shape, {
			handle: 'bottom_left',
			change: new Vec(10, -20),
			crop: initialCrop,
			uncroppedSize: initialSize,
			initialShape: shape,
			aspectRatioLocked: false,
		})
		expect(results).toMatchObject({
			x: 110,
			y: 100,
			props: {
				w: 90,
				h: 80,
				crop: {
					topLeft: { x: 0.1, y: 0 },
					bottomRight: { x: 1, y: 0.8 },
				},
			},
		})
	})

	it('Resizes from the top edge', () => {
		const results = getCropBox(shape, {
			handle: 'top',
			change: new Vec(0, 20),
			crop: initialCrop,
			uncroppedSize: initialSize,
			initialShape: shape,
			aspectRatioLocked: false,
		})
		expect(results).toMatchObject({
			x: 100,
			y: 120,
			props: {
				w: 100,
				h: 80,
				crop: {
					topLeft: { x: 0, y: 0.2 },
					bottomRight: { x: 1, y: 1 },
				},
			},
		})
	})

	it('Resizes from the right edge', () => {
		const results = getCropBox(shape, {
			handle: 'right',
			change: new Vec(-10, 0),
			crop: initialCrop,
			uncroppedSize: initialSize,
			initialShape: shape,
			aspectRatioLocked: false,
		})
		expect(results).toMatchObject({
			x: 100,
			y: 100,
			props: {
				w: 90,
				h: 100,
				crop: {
					topLeft: { x: 0, y: 0 },
					bottomRight: { x: 0.9, y: 1 },
				},
			},
		})
	})

	it('Resizes from the bottom edge', () => {
		const results = getCropBox(shape, {
			handle: 'bottom',
			change: new Vec(0, -20),
			crop: initialCrop,
			uncroppedSize: initialSize,
			initialShape: shape,
			aspectRatioLocked: false,
		})
		expect(results).toMatchObject({
			x: 100,
			y: 100,
			props: {
				w: 100,
				h: 80,
				crop: {
					topLeft: { x: 0, y: 0 },
					bottomRight: { x: 1, y: 0.8 },
				},
			},
		})
	})

	it('Resizes from the left edge', () => {
		const results = getCropBox(shape, {
			handle: 'left',
			change: new Vec(10, 0),
			crop: initialCrop,
			uncroppedSize: initialSize,
			initialShape: shape,
			aspectRatioLocked: false,
		})
		expect(results).toMatchObject({
			x: 110,
			y: 100,
			props: {
				w: 90,
				h: 100,
				crop: {
					topLeft: { x: 0.1, y: 0 },
					bottomRight: { x: 1, y: 1 },
				},
			},
		})
	})

	it.each([
		['top', new Vec(0, 150), 100, MIN_CROP_SIZE],
		['left', new Vec(150, 0), MIN_CROP_SIZE, 100],
		['top_left', new Vec(150, 150), MIN_CROP_SIZE, MIN_CROP_SIZE],
	] as const)(
		'stops the %s handle at the minimum size when edges overlap',
		(handle, change, w, h) => {
			const result = getCropBox(shape, {
				handle,
				change,
				crop: initialCrop,
				uncroppedSize: initialSize,
				initialShape: shape,
				aspectRatioLocked: false,
			})
			expect(result?.props).toCloselyMatchObject({
				w,
				h,
				crop: { topLeft: { x: 1 - w / 100, y: 1 - h / 100 }, bottomRight: { x: 1, y: 1 } },
			})
		}
	)
})

describe('Resizing an off-center crop', () => {
	const uncroppedSize = { w: 200, h: 100 }

	function cropAt(x: number, y: number, w: number, h: number) {
		return {
			topLeft: { x: x / uncroppedSize.w, y: y / uncroppedSize.h },
			bottomRight: { x: (x + w) / uncroppedSize.w, y: (y + h) / uncroppedSize.h },
		}
	}

	function croppedImage(x: number, y: number, w: number, h: number) {
		return { ...shape, props: { ...shape.props, w, h, crop: cropAt(x, y, w, h) } }
	}

	it.each([
		// Each handle hits two different image boundaries depending on where the crop starts.
		['top_left', [20, 30], [-200, -100], [0, 20, 100, 50]],
		['top_left', [60, 10], [-200, -100], [40, 0, 100, 50]],
		['top_right', [100, 30], [200, -100], [100, 20, 100, 50]],
		['top_right', [60, 10], [200, -100], [60, 0, 100, 50]],
		['bottom_left', [20, 30], [-200, 100], [0, 30, 100, 50]],
		['bottom_left', [60, 50], [-200, 100], [40, 50, 100, 50]],
		['bottom_right', [100, 30], [200, 100], [100, 30, 100, 50]],
		['bottom_right', [60, 50], [200, 100], [60, 50, 100, 50]],
		['top', [20, 30], [0, -100], [0, 10, 120, 60]],
		['top', [100, 30], [0, -100], [80, 10, 120, 60]],
		['bottom', [20, 30], [0, 100], [0, 30, 120, 60]],
		['bottom', [100, 30], [0, 100], [80, 30, 120, 60]],
		['left', [60, 10], [-200, 0], [20, 0, 120, 60]],
		['left', [60, 50], [-200, 0], [20, 40, 120, 60]],
		['right', [60, 10], [200, 0], [60, 0, 120, 60]],
		['right', [60, 50], [200, 0], [60, 40, 120, 60]],
	] as const)(
		'clamps %s from %j while keeping the opposite anchor and aspect ratio',
		(handle, [x, y], [dx, dy], [left, top, w, h]) => {
			const image = croppedImage(x, y, 80, 40)
			const result = getCropBox(image, {
				handle,
				change: new Vec(dx, dy),
				crop: image.props.crop,
				uncroppedSize,
				initialShape: image,
				aspectRatioLocked: true,
			})
			expect(result).toCloselyMatchObject({
				x: image.x + left - x,
				y: image.y + top - y,
				props: { w, h, crop: cropAt(left, top, w, h) },
			})
		}
	)

	it.each([
		['top_left', 10, 12],
		['top_right', -20, 5],
		['bottom_left', 20, -5],
		['bottom_right', -10, -12],
		['top', 0, 5],
		['bottom', 0, -5],
		['left', 10, 0],
		['right', -10, 0],
	] as const)(
		'keeps the rotated crop centered and proportional when dragging %s',
		(handle, dx, dy) => {
			const image = { ...croppedImage(20, 20, 80, 40), rotation: Math.PI / 2 }
			const result = getCropBox(image, {
				handle,
				change: new Vec(dx, dy),
				crop: image.props.crop,
				uncroppedSize,
				initialShape: image,
				aspectRatioLocked: true,
				isResizingFromCenter: true,
			})
			expect(result).toCloselyMatchObject({
				x: 95,
				y: 110,
				props: { w: 60, h: 30, crop: cropAt(30, 25, 60, 30) },
			})
		}
	)

	it.each([
		['top and left edges', false, [20, 20], 100, [0, 0, 120, 60]],
		['bottom and right edges', false, [100, 60], 100, [80, 40, 120, 60]],
		['left edge', true, [20, 20], 100, [0, 15, 120, 30]],
		['right edge', true, [100, 60], 100, [80, 55, 120, 30]],
		['top edge', true, [60, 5], 100, [40, 0, 120, 30]],
		['bottom edge', true, [60, 75], 100, [40, 70, 120, 30]],
		['minimum size', false, [20, 20], -100, [48, 24, 24, 12]],
		['minimum size', true, [20, 20], -100, [36, 24, 48, 12]],
	] as const)(
		'stops a centered corner drag at the %s (locked %s)',
		(_, aspectRatioLocked, [x, y], delta, [left, top, w, h]) => {
			const image = croppedImage(x, y, 80, 20)
			const result = getCropBox(
				image,
				{
					handle: 'bottom_right',
					change: new Vec(delta, delta),
					crop: image.props.crop,
					uncroppedSize,
					initialShape: image,
					aspectRatioLocked,
					isResizingFromCenter: true,
				},
				{ minWidth: 24, minHeight: 12 }
			)
			expect(result).toCloselyMatchObject({
				x: image.x + left - x,
				y: image.y + top - y,
				props: { w, h, crop: cropAt(left, top, w, h) },
			})
		}
	)

	it.each([
		['bottom', false, { minHeight: 30 }],
		['right', false, { minWidth: 50 }],
		['right', true, { minHeight: 30 }],
	] as const)(
		'ignores a centered %s drag when the minimum cannot fit (locked %s)',
		(handle, aspectRatioLocked, options) => {
			const image = croppedImage(0, 0, 40, 20)
			const result = getCropBox(
				image,
				{
					handle,
					change: new Vec(10, 10),
					crop: image.props.crop,
					uncroppedSize,
					initialShape: image,
					aspectRatioLocked,
					isResizingFromCenter: true,
				},
				options
			)
			expect(result).toBeUndefined()
		}
	)
})

describe('Resizing crop box from the center', () => {
	// With isResizingFromCenter (alt/option), the crop center stays fixed and the
	// opposite edge mirrors the dragged edge so the crop resizes symmetrically.

	it('Resizes a single axis symmetrically when dragging an edge', () => {
		const results = getCropBox(shape, {
			handle: 'left',
			change: new Vec(10, 0),
			crop: initialCrop,
			uncroppedSize: initialSize,
			initialShape: shape,
			isResizingFromCenter: true,
		})
		// Both the left and right edges move in by 10, keeping the center fixed.
		expect(results).toMatchObject({
			x: 110,
			y: 100,
			props: {
				w: 80,
				h: 100,
				crop: {
					topLeft: { x: 0.1, y: 0 },
					bottomRight: { x: 0.9, y: 1 },
				},
			},
		})
	})

	it('Mirrors the dragged edge regardless of which side is dragged', () => {
		const results = getCropBox(shape, {
			handle: 'right',
			change: new Vec(-10, 0),
			crop: initialCrop,
			uncroppedSize: initialSize,
			initialShape: shape,
			isResizingFromCenter: true,
		})
		// Dragging the right edge in by 10 gives the same symmetric result as the left.
		expect(results).toMatchObject({
			x: 110,
			y: 100,
			props: {
				w: 80,
				h: 100,
				crop: {
					topLeft: { x: 0.1, y: 0 },
					bottomRight: { x: 0.9, y: 1 },
				},
			},
		})
	})

	it('Resizes both axes symmetrically when dragging a corner', () => {
		const results = getCropBox(shape, {
			handle: 'top_left',
			change: new Vec(10, 20),
			crop: initialCrop,
			uncroppedSize: initialSize,
			initialShape: shape,
			isResizingFromCenter: true,
		})
		expect(results).toMatchObject({
			x: 110,
			y: 120,
			props: {
				w: 80,
				h: 60,
				crop: {
					topLeft: { x: 0.1, y: 0.2 },
					bottomRight: { x: 0.9, y: 0.8 },
				},
			},
		})
	})

	it('Keeps the aspect ratio while staying centered with aspectRatioLocked', () => {
		const results = getCropBox(shape, {
			handle: 'top_left',
			change: new Vec(10, 20),
			crop: initialCrop,
			uncroppedSize: initialSize,
			initialShape: shape,
			aspectRatioLocked: true,
			isResizingFromCenter: true,
		})
		// The crop is square (ratio 1) so both half-extents collapse to the larger drag.
		expect(results).toMatchObject({
			x: 110,
			y: 110,
			props: {
				w: 80,
				h: 80,
				crop: {
					topLeft: { x: 0.1, y: 0.1 },
					bottomRight: { x: 0.9, y: 0.9 },
				},
			},
		})
	})

	it('Clamps to the minimum crop size while centered', () => {
		const results = getCropBox(shape, {
			handle: 'left',
			change: new Vec(48, 0),
			crop: initialCrop,
			uncroppedSize: initialSize,
			initialShape: shape,
			isResizingFromCenter: true,
		})
		expect(results).toMatchObject({
			x: 146,
			y: 100,
			props: {
				w: MIN_CROP_SIZE,
				h: 100,
				crop: {
					topLeft: { x: 0.46, y: 0 },
					bottomRight: { x: 0.54, y: 1 },
				},
			},
		})
	})

	it('Preserves a circular crop while centered', () => {
		const results = getCropBox(shape, {
			handle: 'left',
			change: new Vec(10, 0),
			crop: { ...initialCrop, isCircle: true },
			uncroppedSize: initialSize,
			initialShape: shape,
			isResizingFromCenter: true,
		})
		expect(results?.props.crop).toMatchObject({
			topLeft: { x: 0.1, y: 0 },
			bottomRight: { x: 0.9, y: 1 },
			isCircle: true,
		})
	})
})

describe('Resizing crop box when aspect-ratio locked', () => {
	it.each([
		// The opposite corner or edge midpoint stays fixed.
		['top_left', 10, 15, 30, 70 - 50 / 1.5, 80, 70],
		['top_right', -10, 15, 20, 70 - 50 / 1.5, 70, 70],
		['bottom_right', -10, -15, 20, 30, 70, 30 + 50 / 1.5],
		['bottom_left', 10, -15, 30, 30, 80, 30 + 50 / 1.5],
		['top', 0, 15, 31.25, 45, 68.75, 70],
		['right', 15, 0, 20, 25, 95, 75],
		['bottom', 0, 10, 12.5, 30, 87.5, 80],
		['left', 15, 0, 35, 35, 80, 65],
	] as const)(
		'resizes from %s and anchors the opposite side',
		(handle, dx, dy, left, top, right, bottom) => {
			const crop = { topLeft: { x: 0.2, y: 0.3 }, bottomRight: { x: 0.8, y: 0.7 } }
			const result = getCropBox(shape, {
				handle,
				change: new Vec(dx, dy),
				crop,
				uncroppedSize: initialSize,
				initialShape: shape,
				aspectRatioLocked: true,
			})
			expect(result?.props).toCloselyMatchObject({
				w: right - left,
				h: bottom - top,
				crop: {
					topLeft: { x: left / 100, y: top / 100 },
					bottomRight: { x: right / 100, y: bottom / 100 },
				},
			})
		}
	)

	it('When overlapping edges, does not produce a result with < 0 or > 1 for x or y crop dimensions and maintains the aspect ratio', () => {
		const testCrop = {
			topLeft: { x: 0.25, y: 0.25 },
			bottomRight: { x: 0.75, y: 0.75 },
		}
		const initialAspectRatio =
			(testCrop.bottomRight.x - testCrop.topLeft.x) / (testCrop.bottomRight.y - testCrop.topLeft.y)

		// Test extreme resize that would normally cause invalid bounds
		const results = getCropBox(shape, {
			handle: 'top_left',
			change: new Vec(200, 200), // Extreme change
			crop: testCrop,
			uncroppedSize: initialSize,
			initialShape: shape,
			aspectRatioLocked: true,
		})

		expect(results?.props.w).toBeCloseTo(MIN_CROP_SIZE)
		const resized = results!.props.crop!
		// All coordinates should be within valid bounds
		expect(resized.topLeft.x).toBeGreaterThanOrEqual(0)
		expect(resized.topLeft.y).toBeGreaterThanOrEqual(0)
		expect(resized.bottomRight.x).toBeLessThanOrEqual(1)
		expect(resized.bottomRight.y).toBeLessThanOrEqual(1)

		// Crop should have positive dimensions
		const cropWidth = resized.bottomRight.x - resized.topLeft.x
		const cropHeight = resized.bottomRight.y - resized.topLeft.y
		expect(cropWidth).toBeGreaterThan(0)
		expect(cropHeight).toBeGreaterThan(0)

		// Aspect ratio should be maintained
		const newAspectRatio = cropWidth / cropHeight
		expect(newAspectRatio).toBeCloseTo(initialAspectRatio, 5)
	})

	// 1. Boundary collision tests
	describe('Boundary collision scenarios', () => {
		it.each([
			['left', 0, 0.3, 0.4, 0.7, -50, 0],
			['right', 0.6, 0.3, 1, 0.7, 50, 0],
			['top', 0.3, 0, 0.7, 0.4, 0, -50],
		] as const)(
			'ignores an outward drag at the %s boundary',
			(handle, x, y, right, bottom, dx, dy) => {
				const crop = { topLeft: { x, y }, bottomRight: { x: right, y: bottom } }
				expect(
					getCropBox(shape, {
						handle,
						change: new Vec(dx, dy),
						crop,
						uncroppedSize: initialSize,
						initialShape: shape,
						aspectRatioLocked: true,
					})
				).toBeUndefined()
			}
		)
		it('Handles aspect ratio constraint conflicting with boundary constraints', () => {
			// Start with a very wide crop near the top-left corner
			const conflictTestCrop = {
				topLeft: { x: 0.05, y: 0.05 },
				bottomRight: { x: 0.95, y: 0.25 }, // Very wide (4.5:1 ratio)
			}
			const initialAspectRatio =
				(conflictTestCrop.bottomRight.x - conflictTestCrop.topLeft.x) /
				(conflictTestCrop.bottomRight.y - conflictTestCrop.topLeft.y)

			const results = getCropBox(shape, {
				handle: 'top_left',
				change: new Vec(-20, -20), // Try to move beyond both x=0 and y=0
				crop: conflictTestCrop,
				uncroppedSize: initialSize,
				initialShape: shape,
				aspectRatioLocked: true,
			})

			expect(results?.props.w).toBeCloseTo(95)
			const resized = results!.props.crop!
			// Should respect boundaries
			expect(resized.topLeft.x).toBeGreaterThanOrEqual(0)
			expect(resized.topLeft.y).toBeGreaterThanOrEqual(0)
			expect(resized.bottomRight.x).toBeLessThanOrEqual(1)
			expect(resized.bottomRight.y).toBeLessThanOrEqual(1)

			// Should maintain positive dimensions
			const cropWidth = resized.bottomRight.x - resized.topLeft.x
			const cropHeight = resized.bottomRight.y - resized.topLeft.y
			expect(cropWidth).toBeGreaterThan(0)
			expect(cropHeight).toBeGreaterThan(0)

			// Should attempt to maintain aspect ratio where possible
			const newAspectRatio = cropWidth / cropHeight
			expect(newAspectRatio).toBeCloseTo(initialAspectRatio, 2) // Less precision due to boundary conflicts
		})
	})

	// 2. Minimum size constraint tests with aspect ratio locked
	describe('Minimum size constraints with aspect ratio locked', () => {
		it('Enforces minimum size constraints even when they conflict with aspect ratio', () => {
			const smallCrop = {
				topLeft: { x: 0.4, y: 0.4 },
				bottomRight: { x: 0.6, y: 0.6 }, // 20x20 crop
			}

			const results = getCropBox(
				shape,
				{
					handle: 'top_left',
					change: new Vec(15, 15), // Try to make it smaller
					crop: smallCrop,
					uncroppedSize: initialSize,
					initialShape: shape,
					aspectRatioLocked: true,
				},
				{
					minWidth: 25, // Larger than what resize would produce
					minHeight: 25,
				}
			)

			// Should clamp to minimum size constraints
			expect(results?.props.w).toBeCloseTo(25)
			const resized = results!.props.crop!
			const cropWidth = resized.bottomRight.x - resized.topLeft.x
			const cropHeight = resized.bottomRight.y - resized.topLeft.y

			// Minimum size should be respected
			expect(cropWidth * initialSize.w).toBeGreaterThanOrEqual(25)
			expect(cropHeight * initialSize.h).toBeGreaterThanOrEqual(25)
		})

		it('Respects minimum width constraint while maintaining aspect ratio', () => {
			const testCrop = {
				topLeft: { x: 0.2, y: 0.2 },
				bottomRight: { x: 0.6, y: 0.8 }, // 40x60 crop (2:3 ratio)
			}
			const initialAspectRatio =
				(testCrop.bottomRight.x - testCrop.topLeft.x) /
				(testCrop.bottomRight.y - testCrop.topLeft.y)

			const results = getCropBox(
				shape,
				{
					handle: 'left',
					change: new Vec(25, 0), // Try to make it narrower
					crop: testCrop,
					uncroppedSize: initialSize,
					initialShape: shape,
					aspectRatioLocked: true,
				},
				{
					minWidth: 20, // Enforce minimum width
					minHeight: 8,
				}
			)

			expect(results?.props.w).toBeCloseTo(20)
			const resized = results!.props.crop!
			// Width should respect minimum
			const cropWidth = resized.bottomRight.x - resized.topLeft.x
			expect(cropWidth * initialSize.w).toBeCloseTo(20)

			// Aspect ratio should be maintained
			const cropHeight = resized.bottomRight.y - resized.topLeft.y
			const newAspectRatio = cropWidth / cropHeight
			expect(newAspectRatio).toBeCloseTo(initialAspectRatio, 5)
		})

		it('Respects minimum height constraint while maintaining aspect ratio', () => {
			const testCrop = {
				topLeft: { x: 0.2, y: 0.2 },
				bottomRight: { x: 0.8, y: 0.6 }, // 60x40 crop (3:2 ratio)
			}
			const initialAspectRatio =
				(testCrop.bottomRight.x - testCrop.topLeft.x) /
				(testCrop.bottomRight.y - testCrop.topLeft.y)

			const results = getCropBox(
				shape,
				{
					handle: 'top',
					change: new Vec(0, 25), // Try to make it shorter
					crop: testCrop,
					uncroppedSize: initialSize,
					initialShape: shape,
					aspectRatioLocked: true,
				},
				{
					minWidth: 8,
					minHeight: 20, // Enforce minimum height
				}
			)

			expect(results?.props.h).toBeCloseTo(20)
			const resized = results!.props.crop!
			// Height should respect minimum
			const cropHeight = resized.bottomRight.y - resized.topLeft.y
			expect(cropHeight * initialSize.h).toBeCloseTo(20)

			// Aspect ratio should be maintained
			const cropWidth = resized.bottomRight.x - resized.topLeft.x
			const newAspectRatio = cropWidth / cropHeight
			expect(newAspectRatio).toBeCloseTo(initialAspectRatio, 5)
		})
	})

	// 3. Different aspect ratio tests
	describe('Different starting aspect ratios', () => {
		it('Maintains very wide aspect ratio (4:1)', () => {
			const wideCrop = {
				topLeft: { x: 0.1, y: 0.4 },
				bottomRight: { x: 0.9, y: 0.6 }, // 4:1 ratio
			}
			const initialAspectRatio =
				(wideCrop.bottomRight.x - wideCrop.topLeft.x) /
				(wideCrop.bottomRight.y - wideCrop.topLeft.y)
			expect(initialAspectRatio).toBeCloseTo(4, 1) // Verify it's actually 4:1

			const results = getCropBox(shape, {
				handle: 'bottom_right',
				change: new Vec(-20, -5),
				crop: wideCrop,
				uncroppedSize: initialSize,
				initialShape: shape,
				aspectRatioLocked: true,
			})

			expect(results?.props.w).toBeCloseTo(60)
			const resized = results!.props.crop!
			const cropWidth = resized.bottomRight.x - resized.topLeft.x
			const cropHeight = resized.bottomRight.y - resized.topLeft.y
			const newAspectRatio = cropWidth / cropHeight
			expect(newAspectRatio).toBeCloseTo(initialAspectRatio, 5)
		})

		it('Maintains very tall aspect ratio (1:4)', () => {
			const tallCrop = {
				topLeft: { x: 0.4, y: 0.1 },
				bottomRight: { x: 0.6, y: 0.9 }, // 1:4 ratio
			}
			const initialAspectRatio =
				(tallCrop.bottomRight.x - tallCrop.topLeft.x) /
				(tallCrop.bottomRight.y - tallCrop.topLeft.y)
			expect(initialAspectRatio).toBeCloseTo(0.25, 1) // Verify it's actually 1:4

			const results = getCropBox(shape, {
				handle: 'top_left',
				change: new Vec(5, 20),
				crop: tallCrop,
				uncroppedSize: initialSize,
				initialShape: shape,
				aspectRatioLocked: true,
			})

			expect(results?.props.h).toBeCloseTo(60)
			const resized = results!.props.crop!
			const cropWidth = resized.bottomRight.x - resized.topLeft.x
			const cropHeight = resized.bottomRight.y - resized.topLeft.y
			const newAspectRatio = cropWidth / cropHeight
			expect(newAspectRatio).toBeCloseTo(initialAspectRatio, 5)
		})

		it('Maintains perfect square aspect ratio (1:1)', () => {
			const squareCrop = {
				topLeft: { x: 0.25, y: 0.25 },
				bottomRight: { x: 0.75, y: 0.75 }, // 1:1 ratio
			}
			const initialAspectRatio =
				(squareCrop.bottomRight.x - squareCrop.topLeft.x) /
				(squareCrop.bottomRight.y - squareCrop.topLeft.y)
			expect(initialAspectRatio).toBe(1) // Verify it's actually 1:1

			const results = getCropBox(shape, {
				handle: 'left',
				change: new Vec(15, 0),
				crop: squareCrop,
				uncroppedSize: initialSize,
				initialShape: shape,
				aspectRatioLocked: true,
			})

			expect(results?.props.w).toBeCloseTo(35)
			const resized = results!.props.crop!
			const cropWidth = resized.bottomRight.x - resized.topLeft.x
			const cropHeight = resized.bottomRight.y - resized.topLeft.y
			const newAspectRatio = cropWidth / cropHeight
			expect(newAspectRatio).toBeCloseTo(1, 5)
		})

		it('Maintains extreme wide aspect ratio (16:1)', () => {
			const extremeWideCrop = {
				topLeft: { x: 0.05, y: 0.475 },
				bottomRight: { x: 0.85, y: 0.525 }, // ~16:1 ratio
			}
			const initialAspectRatio =
				(extremeWideCrop.bottomRight.x - extremeWideCrop.topLeft.x) /
				(extremeWideCrop.bottomRight.y - extremeWideCrop.topLeft.y)
			expect(initialAspectRatio).toBeCloseTo(16, 1) // Verify it's extremely wide

			const results = getCropBox(shape, {
				handle: 'left',
				change: new Vec(80, 0),
				crop: extremeWideCrop,
				uncroppedSize: { w: 400, h: 400 },
				initialShape: shape,
				aspectRatioLocked: true,
			})

			expect(results?.props.w).toBeCloseTo(240)
			const resized = results!.props.crop!
			const cropWidth = resized.bottomRight.x - resized.topLeft.x
			const cropHeight = resized.bottomRight.y - resized.topLeft.y
			const newAspectRatio = cropWidth / cropHeight
			expect(newAspectRatio).toBeCloseTo(initialAspectRatio, 3) // Less precision for extreme ratios
		})

		it('Maintains extreme tall aspect ratio (1:16)', () => {
			const extremeTallCrop = {
				topLeft: { x: 0.475, y: 0.05 },
				bottomRight: { x: 0.525, y: 0.85 }, // ~1:16 ratio
			}
			const initialAspectRatio =
				(extremeTallCrop.bottomRight.x - extremeTallCrop.topLeft.x) /
				(extremeTallCrop.bottomRight.y - extremeTallCrop.topLeft.y)
			expect(initialAspectRatio).toBeCloseTo(0.0625, 1) // Verify it's extremely tall

			const results = getCropBox(shape, {
				handle: 'top',
				change: new Vec(0, 80),
				crop: extremeTallCrop,
				uncroppedSize: { w: 400, h: 400 },
				initialShape: shape,
				aspectRatioLocked: true,
			})

			expect(results?.props.h).toBeCloseTo(240)
			const resized = results!.props.crop!
			const cropWidth = resized.bottomRight.x - resized.topLeft.x
			const cropHeight = resized.bottomRight.y - resized.topLeft.y
			const newAspectRatio = cropWidth / cropHeight
			expect(newAspectRatio).toBeCloseTo(initialAspectRatio, 3) // Less precision for extreme ratios
		})
	})
})

describe('getCroppedImageDataForReplacedImage', () => {
	function expectValidReplacement({
		w,
		h,
		crop,
	}: ReturnType<typeof getCroppedImageDataForReplacedImage>) {
		expect(Number.isFinite(w)).toBe(true)
		expect(Number.isFinite(h)).toBe(true)
		for (const axis of ['x', 'y'] as const) {
			expect(crop.topLeft[axis]).toBeGreaterThanOrEqual(0)
			expect(crop.topLeft[axis]).toBeLessThan(crop.bottomRight[axis])
			expect(crop.bottomRight[axis]).toBeLessThanOrEqual(1)
		}
	}

	it('preserves aspect ratio when replacing with a wider image', () => {
		// Original: 100x100 square image with a 80x60 crop (4:3 aspect ratio)
		const originalShape: TLImageShape = {
			...shape,
			props: {
				...shape.props,
				w: 80,
				h: 60,
				crop: {
					topLeft: { x: 0.1, y: 0.2 },
					bottomRight: { x: 0.9, y: 0.8 },
				},
			},
		}

		// Replace with a 200x100 image (2:1 aspect ratio - wider than original crop)
		const result = getCroppedImageDataForReplacedImage(originalShape, 200, 100)

		// Should maintain 4:3 aspect ratio of the display
		expect(result.w / result.h).toBeCloseTo(4 / 3, 2)

		// With the new implementation, the crop behavior is different
		const cropWidth = result.crop.bottomRight.x - result.crop.topLeft.x
		const cropHeight = result.crop.bottomRight.y - result.crop.topLeft.y

		// Should maintain reasonable crop dimensions within bounds
		expect(cropWidth).toBeGreaterThan(0)
		expect(cropWidth).toBeLessThanOrEqual(1)
		expect(cropHeight).toBeGreaterThan(0)
		expect(cropHeight).toBeLessThanOrEqual(1)
	})

	it('preserves aspect ratio when replacing with a taller image', () => {
		// Original: 100x100 square image with a 80x60 crop (4:3 aspect ratio)
		const originalShape: TLImageShape = {
			...shape,
			props: {
				...shape.props,
				w: 80,
				h: 60,
				crop: {
					topLeft: { x: 0.1, y: 0.2 },
					bottomRight: { x: 0.9, y: 0.8 },
				},
			},
		}

		// Replace with a 100x200 image (1:2 aspect ratio - taller than original crop)
		const result = getCroppedImageDataForReplacedImage(originalShape, 100, 200)

		// Should maintain 4:3 aspect ratio of the display
		expect(result.w / result.h).toBeCloseTo(4 / 3, 2)

		// Should maintain reasonable crop dimensions within bounds
		const cropWidth = result.crop.bottomRight.x - result.crop.topLeft.x
		const cropHeight = result.crop.bottomRight.y - result.crop.topLeft.y

		expect(cropWidth).toBeGreaterThan(0)
		expect(cropWidth).toBeLessThanOrEqual(1)
		expect(cropHeight).toBeGreaterThan(0)
		expect(cropHeight).toBeLessThanOrEqual(1)
	})

	it('preserves crop center position when possible', () => {
		// Original: crop centered at (0.5, 0.5)
		const originalShape: TLImageShape = {
			...shape,
			props: {
				...shape.props,
				w: 100,
				h: 100,
				crop: {
					topLeft: { x: 0.3, y: 0.3 },
					bottomRight: { x: 0.7, y: 0.7 },
				},
			},
		}

		const result = getCroppedImageDataForReplacedImage(originalShape, 200, 200)

		// Calculate the center of the new crop
		const newCenterX = (result.crop.topLeft.x + result.crop.bottomRight.x) / 2
		const newCenterY = (result.crop.topLeft.y + result.crop.bottomRight.y) / 2

		// Should be close to the original center (0.5, 0.5)
		expect(newCenterX).toBeCloseTo(0.5, 2)
		expect(newCenterY).toBeCloseTo(0.5, 2)
	})

	it('clamps crop to bounds when center would go outside', () => {
		// Original: crop in bottom-right corner
		const originalShape: TLImageShape = {
			...shape,
			props: {
				...shape.props,
				w: 100,
				h: 100,
				crop: {
					topLeft: { x: 0.7, y: 0.7 },
					bottomRight: { x: 1.0, y: 1.0 },
				},
			},
		}

		// Replace with larger image that would require a bigger crop
		const result = getCroppedImageDataForReplacedImage(originalShape, 50, 50)

		// All crop coordinates should be within bounds
		expect(result.crop.topLeft.x).toBeGreaterThanOrEqual(0)
		expect(result.crop.topLeft.y).toBeGreaterThanOrEqual(0)
		expect(result.crop.bottomRight.x).toBeLessThanOrEqual(1)
		expect(result.crop.bottomRight.y).toBeLessThanOrEqual(1)

		// Crop should have positive dimensions
		const cropWidth = result.crop.bottomRight.x - result.crop.topLeft.x
		const cropHeight = result.crop.bottomRight.y - result.crop.topLeft.y
		expect(cropWidth).toBeGreaterThan(0)
		expect(cropHeight).toBeGreaterThan(0)
	})

	it('preserves circular crop setting', () => {
		const originalShape: TLImageShape = {
			...shape,
			props: {
				...shape.props,
				w: 100,
				h: 100,
				crop: {
					topLeft: { x: 0.2, y: 0.2 },
					bottomRight: { x: 0.8, y: 0.8 },
					isCircle: true,
				},
			},
		}

		const result = getCroppedImageDataForReplacedImage(originalShape, 150, 150)

		expect(result.crop.isCircle).toBe(true)
	})

	it('replaces an off-center portrait crop with an 800 by 1200 image', () => {
		// Based on the user's example
		const originalShape: TLImageShape = {
			...shape,
			x: 100,
			y: 100,
			props: {
				...shape.props,
				w: 644.1820234207992,
				h: 892.1606431309451,
				crop: {
					topLeft: { x: 0.5600459726696188, y: 0 },
					bottomRight: { x: 0.9942493696224837, y: 0.4479333333333331 },
					isCircle: false,
				},
			},
		}

		// Replace with some new image dimensions (we don't know the exact new image size from the example)
		// Let's assume a roughly similar size image but different aspect ratio
		const result = getCroppedImageDataForReplacedImage(originalShape, 800, 1200)

		// Should preserve the aspect ratio of the original display
		const originalAspectRatio = 644.1820234207992 / 892.1606431309451
		expect(result.w / result.h).toBeCloseTo(originalAspectRatio, 2)

		// Should preserve circular setting
		expect(result.crop.isCircle).toBe(false)

		// Crop should be within bounds
		expect(result.crop.topLeft.x).toBeGreaterThanOrEqual(0)
		expect(result.crop.topLeft.y).toBeGreaterThanOrEqual(0)
		expect(result.crop.bottomRight.x).toBeLessThanOrEqual(1)
		expect(result.crop.bottomRight.y).toBeLessThanOrEqual(1)
	})

	// Edge cases and regression tests
	it('handles extremely small images', () => {
		const originalShape: TLImageShape = {
			...shape,
			props: {
				...shape.props,
				w: 50,
				h: 50,
				crop: {
					topLeft: { x: 0.2, y: 0.2 },
					bottomRight: { x: 0.8, y: 0.8 },
				},
			},
		}

		const result = getCroppedImageDataForReplacedImage(originalShape, 1, 1)

		// Should handle tiny images gracefully
		expect(result.w).toBeGreaterThan(0)
		expect(result.h).toBeGreaterThan(0)
		expect(result.crop.topLeft.x).toBeGreaterThanOrEqual(0)
		expect(result.crop.topLeft.y).toBeGreaterThanOrEqual(0)
		expect(result.crop.bottomRight.x).toBeLessThanOrEqual(1)
		expect(result.crop.bottomRight.y).toBeLessThanOrEqual(1)
	})

	it('handles extremely large images', () => {
		const originalShape: TLImageShape = {
			...shape,
			props: {
				...shape.props,
				w: 100,
				h: 100,
				crop: {
					topLeft: { x: 0.4, y: 0.4 },
					bottomRight: { x: 0.6, y: 0.6 },
				},
			},
		}

		const result = getCroppedImageDataForReplacedImage(originalShape, 10000, 10000)

		// Should handle large images gracefully
		expect(result.w).toBeGreaterThan(0)
		expect(result.h).toBeGreaterThan(0)
		expect(result.crop.topLeft.x).toBeGreaterThanOrEqual(0)
		expect(result.crop.topLeft.y).toBeGreaterThanOrEqual(0)
		expect(result.crop.bottomRight.x).toBeLessThanOrEqual(1)
		expect(result.crop.bottomRight.y).toBeLessThanOrEqual(1)
	})

	it('keeps the display width and crop for a replacement with zero width', () => {
		const result = getCroppedImageDataForReplacedImage(shape, 0, 100)
		expect(result.w).toBe(initialSize.w)
		expect(result.crop).toMatchObject(initialCrop)
	})

	// The current aspect-ratio calculation divides by zero and returns an infinite height.
	it.fails('returns finite geometry for a zero-width replacement', () => {
		const { x, y, w, h } = getCroppedImageDataForReplacedImage(shape, 0, 100)
		expect([x, y, w, h].every(Number.isFinite)).toBe(true)
	})

	it('keeps the geometry finite and centered for a zero-height replacement', () => {
		const result = getCroppedImageDataForReplacedImage(shape, 100, 0)
		expectValidReplacement(result)
		expect(result.h).toBeGreaterThanOrEqual(0)
		expect(result.w).toBe(initialSize.w)
		expect(result.x + result.w / 2).toBe(shape.x + shape.props.w / 2)
		expect(result.y + result.h / 2).toBe(shape.y + shape.props.h / 2)
	})

	it('handles invalid crop values (outside 0-1 bounds)', () => {
		const originalShape: TLImageShape = {
			...shape,
			props: {
				...shape.props,
				w: 100,
				h: 100,
				crop: {
					topLeft: { x: -0.1, y: -0.1 },
					bottomRight: { x: 1.1, y: 1.1 },
				},
			},
		}

		const result = getCroppedImageDataForReplacedImage(originalShape, 200, 200)
		expectValidReplacement(result)
	})

	function replaceWithInvertedCrop() {
		const crop = { topLeft: { x: 0.8, y: 0.8 }, bottomRight: { x: 0.2, y: 0.2 } }
		return getCroppedImageDataForReplacedImage(
			{ ...shape, props: { ...shape.props, crop } },
			200,
			200
		)
	}

	it('keeps the display bounds and clamps both corners of an inverted crop', () => {
		const result = replaceWithInvertedCrop()
		expect(result).toMatchObject({ x: shape.x, y: shape.y, ...initialSize })
		for (const corner of [result.crop.topLeft, result.crop.bottomRight]) {
			for (const coordinate of [corner.x, corner.y]) {
				expect(coordinate).toBeGreaterThanOrEqual(0)
				expect(coordinate).toBeLessThanOrEqual(1)
			}
		}
	})

	// Inverted input currently collapses both corners to the center.
	it.fails('leaves a visible image area after replacing an inverted crop', () => {
		const { topLeft, bottomRight } = replaceWithInvertedCrop().crop
		expect(bottomRight.x).toBeGreaterThan(topLeft.x)
		expect(bottomRight.y).toBeGreaterThan(topLeft.y)
	})

	it('preserves zoom level when replacing with same aspect ratio', () => {
		// Create a cropped image with specific zoom level
		const originalShape: TLImageShape = {
			...shape,
			props: {
				...shape.props,
				w: 100,
				h: 100,
				crop: {
					topLeft: { x: 0.25, y: 0.25 },
					bottomRight: { x: 0.75, y: 0.75 },
				},
			},
		}

		// Replace with image of same aspect ratio but different size
		const result = getCroppedImageDataForReplacedImage(originalShape, 200, 200)

		// Zoom level should be preserved (crop size should be similar)
		const originalCropWidth = 0.75 - 0.25
		const originalCropHeight = 0.75 - 0.25
		const newCropWidth = result.crop.bottomRight.x - result.crop.topLeft.x
		const newCropHeight = result.crop.bottomRight.y - result.crop.topLeft.y

		expect(newCropWidth).toBeCloseTo(originalCropWidth, 2)
		expect(newCropHeight).toBeCloseTo(originalCropHeight, 2)
	})

	it('handles extreme aspect ratio changes', () => {
		// Start with a square crop
		const originalShape: TLImageShape = {
			...shape,
			props: {
				...shape.props,
				w: 100,
				h: 100,
				crop: {
					topLeft: { x: 0.2, y: 0.2 },
					bottomRight: { x: 0.8, y: 0.8 },
				},
			},
		}

		// Replace with extremely wide image
		const resultWide = getCroppedImageDataForReplacedImage(originalShape, 1000, 10)
		expectValidReplacement(resultWide)
		expect(resultWide.w).toBeGreaterThan(0)
		expect(resultWide.h).toBeGreaterThan(0)

		// Replace with extremely tall image
		const resultTall = getCroppedImageDataForReplacedImage(originalShape, 10, 1000)
		expectValidReplacement(resultTall)
		expect(resultTall.w).toBeGreaterThan(0)
		expect(resultTall.h).toBeGreaterThan(0)
	})

	it('handles default crop (full image)', () => {
		const originalShape: TLImageShape = {
			...shape,
			props: {
				...shape.props,
				w: 100,
				h: 100,
				crop: {
					topLeft: { x: 0, y: 0 },
					bottomRight: { x: 1, y: 1 },
				},
			},
		}

		const result = getCroppedImageDataForReplacedImage(originalShape, 200, 150)

		// Should maintain original display dimensions when replacing full image
		expect(result.w).toBe(100)
		expect(result.h).toBe(75) // Adjusted for new aspect ratio
		expect(result.crop).toEqual({
			topLeft: { x: 0, y: 0 },
			bottomRight: { x: 1, y: 1 },
		})
	})

	it('keeps display dimensions and position finite for a zero-area crop', () => {
		const originalShape: TLImageShape = {
			...shape,
			props: {
				...shape.props,
				w: 100,
				h: 100,
				crop: {
					topLeft: { x: 0.5, y: 0.5 },
					bottomRight: { x: 0.5, y: 0.5 }, // Zero width/height crop - invalid
				},
			},
		}

		const result = getCroppedImageDataForReplacedImage(originalShape, 200, 200)
		expect(Number.isFinite(result.w)).toBe(true)
		expect(Number.isFinite(result.h)).toBe(true)
		expect(Number.isFinite(result.x)).toBe(true)
		expect(Number.isFinite(result.y)).toBe(true)
	})

	it('handles MAX_ZOOM constraint correctly', () => {
		// Create a heavily zoomed crop (near MAX_ZOOM limit)
		const originalShape: TLImageShape = {
			...shape,
			props: {
				...shape.props,
				w: 100,
				h: 100,
				crop: {
					topLeft: { x: 0.4, y: 0.4 },
					bottomRight: { x: 0.6, y: 0.6 }, // 0.2x0.2 = 5x zoom
				},
			},
		}

		// Replace with image that would exceed MAX_ZOOM
		const result = getCroppedImageDataForReplacedImage(originalShape, 100, 50)

		// Should respect MAX_ZOOM constraint where applicable
		const cropWidth = result.crop.bottomRight.x - result.crop.topLeft.x
		const cropHeight = result.crop.bottomRight.y - result.crop.topLeft.y

		expect(cropHeight).toBeCloseTo(1 / MAX_ZOOM)
		expect(cropWidth).toBeCloseTo(1 / (2 * MAX_ZOOM))
	})

	it('preserves visual center position on page', () => {
		const originalShape: TLImageShape = {
			...shape,
			x: 100,
			y: 50,
			props: {
				...shape.props,
				w: 200,
				h: 100,
				crop: {
					topLeft: { x: 0.2, y: 0.2 },
					bottomRight: { x: 0.8, y: 0.8 },
				},
			},
		}

		// Calculate original visual center
		const originalCenterX = 100 + 200 / 2
		const originalCenterY = 50 + 100 / 2

		const result = getCroppedImageDataForReplacedImage(originalShape, 300, 150)

		// Calculate new visual center
		const newCenterX = result.x + result.w / 2
		const newCenterY = result.y + result.h / 2

		// Visual center should be preserved
		expect(newCenterX).toBeCloseTo(originalCenterX, 1)
		expect(newCenterY).toBeCloseTo(originalCenterY, 1)
	})

	it('falls back to the full image for a null crop', () => {
		const originalShape: TLImageShape = {
			...shape,
			props: {
				...shape.props,
				w: 100,
				h: 100,
				crop: null as any, // Simulate null crop
			},
		}

		const result = getCroppedImageDataForReplacedImage(originalShape, 200, 200)

		// Should treat null crop as default crop
		expect(result.crop).toEqual({
			topLeft: { x: 0, y: 0 },
			bottomRight: { x: 1, y: 1 },
		})
	})

	it('preserves the 1816 by 712 landscape display while adjusting the vertical crop', () => {
		// Real example from user: Bernie Sanders image being replaced with Twitter yeast image
		const originalShape: TLImageShape = {
			...shape,
			x: 100,
			y: 100,
			props: {
				...shape.props,
				w: 1816.0434827332786,
				h: 711.5166728916853,
				crop: {
					topLeft: {
						x: 0.33373112506807145,
						y: 0.6111179977678004,
					},
					bottomRight: {
						x: 0.6670644584014045,
						y: 0.7083979367030662,
					},
					isCircle: false,
				},
			},
		}

		// Original asset: 800x1074 (Bernie Sanders image)
		// New asset: 942x872 (Twitter yeast image)
		const result = getCroppedImageDataForReplacedImage(originalShape, 942, 872)

		// Should preserve display dimensions
		expect(result.w).toBeCloseTo(1816.0434827332786, 1)
		expect(result.h).toBeCloseTo(711.5166728916853, 1)

		// Should preserve the crop area but adjust coordinates for new image aspect ratio
		// The crop should be similar but adjusted for the new image's aspect ratio
		expect(result.crop.topLeft.x).toBeCloseTo(0.33373112506807145, 2)
		expect(result.crop.bottomRight.x).toBeCloseTo(0.6670644584014045, 2)

		// Y coordinates should shift slightly due to aspect ratio change
		// Original image: 800/1074 ≈ 0.745 aspect ratio
		// New image: 942/872 ≈ 1.081 aspect ratio
		expect(result.crop.topLeft.y).toBeCloseTo(0.589, 1) // Should be around 0.589
		expect(result.crop.bottomRight.y).toBeCloseTo(0.73, 1) // Should be around 0.730

		// Should preserve circle setting
		expect(result.crop.isCircle).toBe(false)

		// Crop should be within valid bounds
		expect(result.crop.topLeft.x).toBeGreaterThanOrEqual(0)
		expect(result.crop.topLeft.y).toBeGreaterThanOrEqual(0)
		expect(result.crop.bottomRight.x).toBeLessThanOrEqual(1)
		expect(result.crop.bottomRight.y).toBeLessThanOrEqual(1)
	})

	it('preserves the 205 by 327 portrait display while adjusting the horizontal crop', () => {
		// Second real example: Twitter yeast image being replaced with screenshot
		const originalShape: TLImageShape = {
			...shape,
			x: 100,
			y: 100,
			props: {
				...shape.props,
				w: 205.04988142156844,
				h: 326.9950273786993,
				crop: {
					topLeft: {
						x: 0.23316482887716639,
						y: 0.38688411384568194,
					},
					bottomRight: {
						x: 0.42665668980670746,
						y: 0.720217447179015,
					},
					isCircle: false,
				},
			},
		}

		// Original asset: 942x872 (Twitter yeast image, aspect ratio ≈ 1.081)
		// New asset: 1285x765 (Screenshot, aspect ratio ≈ 1.679)
		const result = getCroppedImageDataForReplacedImage(originalShape, 1285, 765)

		// Should preserve display dimensions
		expect(result.w).toBeCloseTo(205.04988142156844, 1)
		expect(result.h).toBeCloseTo(326.9950273786993, 1)

		// Y coordinates should remain exactly the same (key requirement)
		expect(result.crop.topLeft.y).toBeCloseTo(0.38688411384568194, 6)
		expect(result.crop.bottomRight.y).toBeCloseTo(0.720217447179015, 6)

		// X coordinates should adjust for the new image aspect ratio
		// Going from wider to even wider image should adjust X coordinates
		expect(result.crop.topLeft.x).toBeCloseTo(0.2677, 3) // Should be around 0.2677
		expect(result.crop.bottomRight.x).toBeCloseTo(0.3921, 3) // Should be around 0.3921

		// Should preserve circle setting
		expect(result.crop.isCircle).toBe(false)

		// Crop should be within valid bounds
		expect(result.crop.topLeft.x).toBeGreaterThanOrEqual(0)
		expect(result.crop.topLeft.y).toBeGreaterThanOrEqual(0)
		expect(result.crop.bottomRight.x).toBeLessThanOrEqual(1)
		expect(result.crop.bottomRight.y).toBeLessThanOrEqual(1)
	})
})

describe('isImageAspectRatioChecked', () => {
	const partialCrop = { topLeft: { x: 0.1, y: 0.1 }, bottomRight: { x: 0.9, y: 0.9 } }

	function checkedOptions(props: Partial<TLImageShape['props']>) {
		const image = { ...shape, props: { ...shape.props, ...props } }
		return ASPECT_RATIO_OPTIONS.filter((option) => isImageAspectRatioChecked(image, option))
	}

	it.each<[Partial<TLImageShape['props']>, string[]]>([
		[{ crop: null }, ['original']],
		[{ crop: initialCrop }, ['original']],
		// A default-bounds crop with an explicit isCircle counts as cropped.
		[{ w: 100, h: 100, crop: { ...initialCrop, isCircle: true } }, ['circle']],
		[{ w: 100, h: 100, crop: { ...initialCrop, isCircle: false } }, ['square']],
		// Square has a 0.1 tolerance.
		[{ w: 109, h: 100, crop: partialCrop }, ['square']],
		[{ w: 112, h: 100, crop: partialCrop }, []],
		[{ w: 100, h: 100, crop: { ...partialCrop, isCircle: true } }, ['circle']],
		[{ w: 160, h: 90, crop: { ...partialCrop, isCircle: true } }, ['circle', 'wide']],
		// The other ratios have a 0.01 tolerance.
		[{ w: 400, h: 300, crop: partialCrop }, ['landscape']],
		[{ w: 300, h: 400, crop: partialCrop }, ['portrait']],
		[{ w: 1600, h: 900, crop: partialCrop }, ['wide']],
		[{ w: 404, h: 300, crop: partialCrop }, []],
	])('checks the matching options for %j', (props, expected) => {
		expect(checkedOptions(props)).toEqual(expected)
	})
})

describe('applyImageAspectRatio', () => {
	it('undoes in one step when entering crop mode first, as the image toolbar does', () => {
		const before = editor.getShape<TLImageShape>(shape.id)!
		editor.select(shape.id)
		editor.run(() => {
			editor.setCurrentTool('select.crop.idle')
			applyImageAspectRatio(editor, before, 'wide')
		})
		expect(isImageAspectRatioChecked(editor.getShape<TLImageShape>(shape.id)!, 'wide')).toBe(true)

		editor.undo()
		expect(editor.getShape(shape.id)).toEqual(before)
	})
})
