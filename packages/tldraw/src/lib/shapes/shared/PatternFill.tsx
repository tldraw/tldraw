import {
	useColorMode,
	useEditor,
	useSvgExportContext,
	useUniqueSafeId,
	useValue,
} from '@tldraw/editor'
import { useGetHashPatternZoomName } from './defaultStyleDefs'

export function PatternFill({
	d,
	fillColor,
	patternFillFallbackColor,
	scale = 1,
}: {
	d: string
	fillColor: string
	patternFillFallbackColor: string
	scale?: number
}) {
	const editor = useEditor()
	const svgExport = useSvgExportContext()
	const colorMode = useColorMode()
	const getHashPatternZoomName = useGetHashPatternZoomName()
	const scaledPatternId = useUniqueSafeId()

	const sharedPatternId = useValue(
		'fill pattern',
		() => {
			if (svgExport) return getHashPatternZoomName(1, colorMode)
			const zoom = editor.getEfficientZoomLevel() * scale
			return zoom <= 0.18 ? null : getHashPatternZoomName(zoom, colorMode)
		},
		[editor, svgExport, scale, colorMode, getHashPatternZoomName]
	)
	const needsScaledPattern = sharedPatternId && !svgExport && scale !== 1
	const patternId = needsScaledPattern ? scaledPatternId : sharedPatternId

	return (
		<>
			{needsScaledPattern && (
				<pattern
					id={scaledPatternId}
					href={`#${sharedPatternId}`}
					patternTransform={`scale(${scale})`}
				/>
			)}
			<path fill={fillColor} d={d} />
			<path fill={patternId ? `url(#${patternId})` : patternFillFallbackColor} d={d} />
		</>
	)
}
