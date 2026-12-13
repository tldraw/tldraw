import { useSvgExportContext, useUniqueSafeId } from '@tldraw/editor'
import { usePatternId } from './defaultStyleDefs'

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
	const svgExport = useSvgExportContext()
	const sharedPatternId = usePatternId(scale, !!svgExport)
	const scaledPatternId = useUniqueSafeId()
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
