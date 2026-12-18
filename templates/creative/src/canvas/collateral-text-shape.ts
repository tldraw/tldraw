import { TextShapeUtil } from 'tldraw'

/**
 * The text shape, with a line height per shape. Collateral sets display type tighter than body
 * copy, and the theme only has one line height for every text shape.
 */
export const CollateralTextShapeUtil = TextShapeUtil.configure({
	getCustomDisplayValues(_editor, shape) {
		const { lineHeight } = shape.meta
		return typeof lineHeight === 'number' ? { lineHeight } : {}
	},
})
