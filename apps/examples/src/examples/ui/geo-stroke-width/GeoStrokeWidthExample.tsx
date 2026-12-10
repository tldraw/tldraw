import { useRef, useState } from 'react'
import {
	DefaultStylePanel,
	DefaultStylePanelContent,
	GeoShapeUtil,
	StylePanelSection,
	StyleProp,
	T,
	TLComponents,
	TLUiStylePanelProps,
	Tldraw,
	geoShapeProps,
	toRichText,
	useStylePanelContext,
} from 'tldraw'
import 'tldraw/tldraw.css'
import './geo-stroke-width.css'

// [1]
const MIN_STROKE_WIDTH = 0.5
const MAX_STROKE_WIDTH = 40

const StrokeWidthStyle = StyleProp.define('example:strokeWidth', {
	defaultValue: 3.5,
	type: T.positiveNumber,
})

// [2]
declare module '@tldraw/tlschema' {
	interface TLGeoShapeProps {
		strokeWidth?: number
	}
}

// [3]
class StrokeWidthGeoShapeUtil extends GeoShapeUtil.configure({
	getCustomDisplayValues(_editor, shape) {
		const { strokeWidth } = shape.props
		if (strokeWidth === undefined) return {}

		return {
			strokeWidth,
			strokeRoundness: strokeWidth * 2,
			labelExtraPadding: strokeWidth,
		}
	},
}) {
	static override props = { ...geoShapeProps, strokeWidth: StrokeWidthStyle }

	override getDefaultProps() {
		return { ...super.getDefaultProps(), strokeWidth: StrokeWidthStyle.defaultValue }
	}
}

const shapeUtils = [StrokeWidthGeoShapeUtil]

// [4]
function StrokeWidthInput() {
	const { styles, onValueChange, onHistoryMark } = useStylePanelContext()
	const rDidMarkHistory = useRef(false)
	const [draft, setDraft] = useState<string | null>(null)
	const strokeWidth = styles.get(StrokeWidthStyle)
	if (strokeWidth === undefined) return null

	const sharedValue = strokeWidth.type === 'shared' ? String(strokeWidth.value) : ''

	// [5]
	function handleFocus() {
		setDraft(sharedValue)
	}

	// [6]
	function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
		setDraft(e.currentTarget.value)
		const value = e.currentTarget.valueAsNumber
		if (Number.isNaN(value)) return

		if (!rDidMarkHistory.current) {
			onHistoryMark('set stroke width')
			rDidMarkHistory.current = true
		}
		onValueChange(StrokeWidthStyle, Math.min(MAX_STROKE_WIDTH, Math.max(MIN_STROKE_WIDTH, value)))
	}

	function handleBlur() {
		setDraft(null)
		rDidMarkHistory.current = false
	}

	// [7]
	function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
		if (e.key === 'Enter') e.currentTarget.blur()
	}

	return (
		<label className="stroke-width-input">
			<span>Stroke width</span>
			<input
				type="number"
				min={MIN_STROKE_WIDTH}
				max={MAX_STROKE_WIDTH}
				step={0.5}
				title="Stroke width at the shape's base scale"
				value={draft ?? sharedValue}
				placeholder={strokeWidth.type === 'mixed' ? '—' : undefined}
				onFocus={handleFocus}
				onChange={handleChange}
				onBlur={handleBlur}
				onKeyDown={handleKeyDown}
			/>
		</label>
	)
}

// [8]
function CustomStylePanel(props: TLUiStylePanelProps) {
	return (
		<DefaultStylePanel {...props}>
			<DefaultStylePanelContent />
			<StylePanelSection>
				<StrokeWidthInput />
			</StylePanelSection>
		</DefaultStylePanel>
	)
}

const components: TLComponents = {
	StylePanel: CustomStylePanel,
}

export default function GeoStrokeWidthExample() {
	return (
		<div className="tldraw__editor">
			<Tldraw
				shapeUtils={shapeUtils}
				components={components}
				onMount={(editor) => {
					if (editor.getCurrentPageShapeIds().size > 0) return
					editor.createShapes([
						{
							type: 'geo',
							x: 100,
							y: 100,
							props: { w: 160, h: 120, strokeWidth: 1, richText: toRichText('1px') },
						},
						{
							type: 'geo',
							x: 320,
							y: 100,
							props: { w: 160, h: 120, strokeWidth: 6, richText: toRichText('6px') },
						},
						{
							type: 'geo',
							x: 540,
							y: 100,
							props: {
								w: 160,
								h: 120,
								geo: 'ellipse',
								strokeWidth: 16,
								richText: toRichText('16px'),
							},
						},
					])
					editor.selectAll()
				}}
			/>
		</div>
	)
}

/*
This example gives geo shapes a numeric stroke width, with a number input in the
style panel. Built-in geo shapes only offer four stroke sizes: s, m, l, and xl.

The width is in page units, like a shape's position and size. At 100% zoom and
the shape's base scale, one unit is one pixel. Shapes created in dynamic size
mode have a different `scale` prop, and the geo shape multiplies the stroke
width by it.

[1]
The stroke width is a numeric style. Because it's a style, the editor remembers
the last value for the next shape you draw. The style panel shows it only when
it's relevant, and reports a "mixed" value when the selected shapes disagree.

The default of 3.5 matches the built-in "m" size in the default theme.
`T.positiveNumber` rejects negative, `NaN`, and infinite widths from the API or
from pasted content.

[2]
Declaration merging adds `strokeWidth` to the geo shape's props type. The merge
applies to the whole app, so we make the prop optional. Code elsewhere that
builds geo props without it still compiles. The `undefined` check in
`getCustomDisplayValues` exists only for TypeScript: the editor fills in every
style prop when it creates a shape.

Documents saved before this prop existed don't have it, and the store's
validator rejects those shapes. A real app needs a props migration that adds it.

[3]
The geo shape resolves its stroke width in `getCustomDisplayValues`. Overriding
it here changes rendering, hit testing, and image exports.

We also scale two values that the built-in shape derives from the stroke width.
`strokeRoundness` sets the corner roundness of the selection indicator for
"draw" dashes. `labelExtraPadding` is added to the label's minimum width when the
shape measures where the text wraps.

The size style still sets the label's font size. It no longer changes the
stroke.

[4]
`useStylePanelContext` gives us the shared value across the selection. Its
`onValueChange` applies the style to the selected shapes and to the next shapes
you draw. The input appears only when the geo tool is active or geo shapes are
selected.

[5]
While the input has focus, it shows exactly what you typed. Otherwise typing
"1.5" would be interrupted at "1.", which isn't a number yet. Values past the
limit stay on screen too: "45" sets the width to 40, and the input reads 40 once
you leave it.

When the input doesn't have focus, it shows the shared value, so it follows
selection changes and undo. Another user's changes appear once you leave the
input.

[6]
A number input fires a change for every key press and every step of its arrow
buttons. We mark a history stopping point on the first change and reset it on
blur, so one edit undoes in one step. We ignore empty or partial input. We clamp
the value so a typo like 4000 becomes 40.

[7]
Enter leaves the input, so keyboard shortcuts work on the canvas again. The style
panel already handles Escape the same way.

[8]
We render the full default style panel and add our input below it. Its own
`StylePanelSection` gives it the same divider as the other sections. To place
the input somewhere else, build the panel from its sections instead, as the
stroke size picker example does.
*/
