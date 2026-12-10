import {
	DefaultColorStyle,
	DefaultFillStyle,
	DefaultStylePanel,
	GeoShapeUtil,
	GeoShapeUtilDisplayValues,
	StyleProp,
	StylePanelArrowKindPicker,
	StylePanelArrowheadPicker,
	StylePanelButtonPicker,
	StylePanelDashPicker,
	StylePanelFillPicker,
	StylePanelFontPicker,
	StylePanelGeoShapePicker,
	StylePanelLabelAlignPicker,
	StylePanelOpacityPicker,
	StylePanelSection,
	StylePanelSizePicker,
	StylePanelSplinePicker,
	StylePanelTextAlignPicker,
	T,
	TLComponents,
	TLDefaultColor,
	TLDefaultColorStyle,
	TLDefaultFillStyle,
	TLShapePartial,
	TLUiStylePanelProps,
	Tldraw,
	geoShapeProps,
	getColorStyleItems,
	getColorValue,
	toRichText,
	useEditor,
	useStylePanelContext,
	useValue,
} from 'tldraw'
import 'tldraw/tldraw.css'
import './fill-and-outline-colors.css'

// [1]
const OutlineColorStyle = StyleProp.define('example:outlineColor', {
	defaultValue: '',
	type: T.string,
})

const FillColorStyle = StyleProp.define('example:fillColor', {
	defaultValue: '',
	type: T.string,
})

const FontColorStyle = StyleProp.define('example:fontColor', {
	defaultValue: '',
	type: T.string,
})

// [2]
declare module '@tldraw/tlschema' {
	interface TLGeoShapeProps {
		outlineColor?: string
		fillColor?: string
		fontColor?: string
	}
}

// [3]
class CustomColorGeoShapeUtil extends GeoShapeUtil.configure({
	getCustomDisplayValues(_editor, shape) {
		const { fill, outlineColor, fillColor, fontColor } = shape.props
		const values: Partial<GeoShapeUtilDisplayValues> = {}

		if (outlineColor) {
			values.strokeColor = outlineColor
		}

		if (fillColor && fill !== 'none' && fill !== 'semi') {
			values.fillColor = fillColor
			values.patternFillFallbackColor = fillColor
		}

		if (fontColor) {
			values.labelColor = fontColor
		}

		return values
	},
}) {
	static override props = {
		...geoShapeProps,
		outlineColor: OutlineColorStyle,
		fillColor: FillColorStyle,
		fontColor: FontColorStyle,
	}

	override getDefaultProps() {
		return {
			...super.getDefaultProps(),
			outlineColor: OutlineColorStyle.defaultValue,
			fillColor: FillColorStyle.defaultValue,
			fontColor: FontColorStyle.defaultValue,
		}
	}
}

const shapeUtils = [CustomColorGeoShapeUtil]

const LabelColorStyle = geoShapeProps.labelColor as StyleProp<TLDefaultColorStyle>

function useThemeColors() {
	const editor = useEditor()
	return useValue('theme colors', () => editor.getCurrentTheme().colors[editor.getColorMode()], [
		editor,
	])
}

// [4]
function ThemeColorPicker() {
	const { styles, onValueChange } = useStylePanelContext()
	const colors = useThemeColors()
	const color = styles.get(DefaultColorStyle)
	if (color === undefined) return null

	function handleValueChange(style: StyleProp<string>, value: string) {
		onValueChange(style, value)
		onValueChange(OutlineColorStyle, '')
		onValueChange(FillColorStyle, '')
		onValueChange(FontColorStyle, '')
	}

	return (
		<StylePanelButtonPicker
			title="Color"
			uiType="color"
			style={DefaultColorStyle}
			items={getColorStyleItems(colors)}
			value={color}
			onValueChange={handleValueChange}
		/>
	)
}

// [5]
const MIXED_PLACEHOLDER = '#010203'

function CustomColorInput({
	label,
	style,
	themeStyle = DefaultColorStyle,
	themeShade,
	onPick,
}: {
	label: string
	style: StyleProp<string>
	themeStyle?: StyleProp<TLDefaultColorStyle>
	themeShade: keyof TLDefaultColor | null
	onPick?(): void
}) {
	const { styles, onValueChange, onHistoryMark } = useStylePanelContext()
	const colors = useThemeColors()
	const custom = styles.get(style)
	const themeColor = styles.get(themeStyle)
	if (custom === undefined) return null

	// [6]
	let value: string | null = null
	if (custom.type === 'shared') {
		if (custom.value) {
			value = custom.value
		} else if (themeColor?.type === 'shared' && themeShade) {
			value = getColorValue(colors, themeColor.value, themeShade)
		}
	}

	// [7]
	function handleClick() {
		onHistoryMark(`set ${label.toLowerCase()}`)
	}

	function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
		onValueChange(style, e.currentTarget.value)
		onPick?.()
	}

	return (
		<label className="custom-color-input">
			<span>{label}</span>
			<input
				type="color"
				data-mixed={value === null}
				value={value ?? MIXED_PLACEHOLDER}
				onClick={handleClick}
				onChange={handleChange}
			/>
		</label>
	)
}

// [8]
const FILL_SHADES: Record<TLDefaultFillStyle, keyof TLDefaultColor> = {
	none: 'semi',
	semi: 'semi',
	solid: 'semi',
	pattern: 'pattern',
	fill: 'fill',
	'lined-fill': 'linedFill',
}

function CustomColorInputs() {
	const editor = useEditor()
	const { styles } = useStylePanelContext()
	const fill = styles.get(DefaultFillStyle)
	const fillShade = fill?.type === 'shared' ? FILL_SHADES[fill.value] : null

	// [9]
	function fillEmptyShapes() {
		const emptyShapes = editor.getSelectedShapes().filter((shape) => {
			if (!editor.styleProps[shape.type]?.has(DefaultFillStyle)) return false
			const value = (shape.props as { fill: TLDefaultFillStyle }).fill
			return value === 'none' || value === 'semi'
		})
		editor.updateShapes(
			emptyShapes.map(
				(shape) => ({ id: shape.id, type: shape.type, props: { fill: 'solid' } }) as TLShapePartial
			)
		)

		const nextFill = editor.getStyleForNextShape(DefaultFillStyle)
		if (nextFill === 'none' || nextFill === 'semi') {
			editor.setStyleForNextShapes(DefaultFillStyle, 'solid')
		}
	}

	return (
		<div className="custom-color-inputs">
			<CustomColorInput
				label="Fill color"
				style={FillColorStyle}
				themeShade={fillShade}
				onPick={fillEmptyShapes}
			/>
			<CustomColorInput label="Outline color" style={OutlineColorStyle} themeShade="solid" />
			<CustomColorInput
				label="Font color"
				style={FontColorStyle}
				themeStyle={LabelColorStyle}
				themeShade="solid"
			/>
		</div>
	)
}

// [10]
function useIsStylingOnlyGeoShapes() {
	const editor = useEditor()
	return useValue(
		'is styling only geo shapes',
		() => {
			const selectedShapes = editor.getSelectedShapes()
			if (editor.isIn('select') && selectedShapes.length > 0) {
				return selectedShapes.every((shape) => shape.type === 'geo')
			}
			return editor.getCurrentToolId() === 'geo'
		},
		[editor]
	)
}

// [11]
function CustomStylePanel(props: TLUiStylePanelProps) {
	const isStylingOnlyGeoShapes = useIsStylingOnlyGeoShapes()
	return (
		<DefaultStylePanel {...props}>
			<StylePanelSection>
				{isStylingOnlyGeoShapes ? <CustomColorInputs /> : <ThemeColorPicker />}
				<StylePanelOpacityPicker />
			</StylePanelSection>
			<StylePanelSection>
				<StylePanelFillPicker />
				<StylePanelDashPicker />
				<StylePanelSizePicker />
			</StylePanelSection>
			<StylePanelSection>
				<StylePanelFontPicker />
				<StylePanelTextAlignPicker />
				<StylePanelLabelAlignPicker />
			</StylePanelSection>
			<StylePanelSection>
				<StylePanelGeoShapePicker />
				<StylePanelArrowKindPicker />
				<StylePanelArrowheadPicker />
				<StylePanelSplinePicker />
			</StylePanelSection>
		</DefaultStylePanel>
	)
}

const components: TLComponents = {
	StylePanel: CustomStylePanel,
}

export default function FillAndOutlineColorsExample() {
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
							props: {
								w: 200,
								h: 120,
								fill: 'solid',
								outlineColor: '#0b6e4f',
								fillColor: '#f6c945',
								fontColor: '#8b1e3f',
								richText: toRichText('Custom colors'),
							},
						},
						{
							type: 'geo',
							x: 360,
							y: 100,
							props: {
								w: 200,
								h: 120,
								geo: 'ellipse',
								color: 'violet',
								fill: 'solid',
								richText: toRichText('Theme color'),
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
This example gives geo shapes separate fill, outline, and font colors. When you
style geo shapes, the style panel shows a native color input for each one in
place of the theme color swatches.

[1]
Each custom color is a style that holds a hex string. An empty string means the
shape has no custom color, so it draws with its theme color. New shapes look the
same as they do without this example, and they adapt to dark mode.

Because these are styles, the editor remembers the last values for the next
shape you draw. The style panel shows them only when they're relevant, and
reports a "mixed" value when the selected shapes disagree. In a real app, use a
stricter validator than `T.string` to check the hex format.

[2]
Declaration merging adds the new props to the geo shape's props type. The merge
applies to the whole app, so we make the props optional. Code elsewhere that
builds geo props without them still compiles.

Documents saved before these props existed don't have them, and the store's
validator rejects those shapes. A real app needs a props migration that adds
them. Copying these shapes into a document without this shape util fails the
same way.

[3]
The geo shape resolves the colors it draws with in `getCustomDisplayValues`.
Overriding them here covers both the canvas and image exports.

The font color sets the color of the shape's label.

The "semi" fill ignores the shape's color. It uses a neutral color from the
theme: off-white in light mode, near-black in dark mode. We leave it alone.

A custom pattern fill draws the picked color under the theme's hatching. The
built-in pattern fill uses the pattern shade of the theme color instead, so the
two look different.

[4]
This picker is a `StylePanelButtonPicker` bound to `DefaultColorStyle`, like the
built-in color picker. The panel shows it for arrows, text, and other shapes,
and for a selection that mixes them with geo shapes. Our `onValueChange` also
clears the custom colors, so the geo shapes in a mixed selection take the theme
color too. Other shapes don't have the custom color styles, so the editor skips
them for those calls.

[5]
A native color input always needs a valid hex value. When the selected shapes
disagree, we show a placeholder that nobody is likely to pick and dim the input
with CSS. Picking the placeholder color itself wouldn't fire a change event.

[6]
When a shape has no custom color, the input shows the theme color the shape is
drawn with. The label's theme color is its own style, the geo shape's
`labelColor` prop, so the font input reads that one. tldraw doesn't export that
style by name, so we take it from `geoShapeProps`.

[7]
The native picker fires a change for every step while you drag around it. We
mark a history stopping point once, when the input is clicked, so the whole pick
undoes in one step. Clicking the label also clicks the input.

[8]
The built-in geo shape draws each fill kind with a different shade of the theme
color. The fill input looks up the same shade, so it shows the color the fill is
drawn with. For "none" and "semi", it shows the shade a solid fill would use,
because picking a fill color switches those shapes to solid. If the selected
shapes have different fill kinds and no custom fill color, the input shows the
mixed state.

[9]
Picking a fill color on a shape with no fill, or with the "semi" fill, would
look like it did nothing. We switch every selected shape with one of those fills
to solid, including draw shapes and arrows, and do the same for the next shape
you draw. We check each shape on its own rather than the selection's shared
fill, so a selection that mixes filled and unfilled shapes works too.

[10]
The style panel shows styles for the selected shapes, or for the current tool
when nothing is selected. We check the same things to find out whether every
shape being styled is a geo shape.

[11]
We build the style panel from the same sections as the default panel. See
`DefaultStylePanelContent` for the full list. Forward the panel's props to
`DefaultStylePanel`: the editor passes `isMobile` when it renders the panel in
the mobile toolbar popover. In the color section, geo shapes get the three color
inputs and everything else gets the theme color swatches.
*/
