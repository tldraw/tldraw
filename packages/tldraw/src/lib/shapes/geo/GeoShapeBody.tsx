import { TLGeoShape } from '@tldraw/editor'
import { PathBuilder } from '../shared/PathBuilder'
import { PatternFill } from '../shared/PatternFill'

export function GeoShapeBody({
	shape,
	shouldScale,
	forceSolid,
	strokeColor,
	strokeWidth: unscaledStrokeWidth,
	fillColor,
	patternFillFallbackColor,
	path,
}: {
	shape: TLGeoShape
	shouldScale: boolean
	forceSolid: boolean
	strokeColor: string
	strokeWidth: number
	fillColor: string
	patternFillFallbackColor: string
	path: PathBuilder
}) {
	const scaleToUse = shouldScale ? shape.props.scale : 1
	const strokeWidth = unscaledStrokeWidth * scaleToUse
	const { dash, fill } = shape.props

	const fillPath =
		dash === 'draw' && !forceSolid
			? path.toDrawD({ strokeWidth, randomSeed: shape.id, passes: 1, offset: 0, onlyFilled: true })
			: path.toD({ onlyFilled: true })

	return (
		<>
			{fill === 'none' ? null : fill === 'pattern' ? (
				<PatternFill
					d={fillPath}
					fillColor={fillColor}
					patternFillFallbackColor={patternFillFallbackColor}
					scale={scaleToUse}
				/>
			) : (
				<path fill={fillColor} d={fillPath} />
			)}
			{path.toSvg({
				style: dash,
				strokeWidth,
				forceSolid,
				randomSeed: shape.id,
				props: { fill: 'none', stroke: strokeColor },
			})}
		</>
	)
}
