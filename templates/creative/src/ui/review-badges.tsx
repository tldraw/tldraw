import { useEditor, useValue } from 'tldraw'
import { getOverflows, isCollateral } from '../collateral/collateral'
import { REVIEW_LABELS, getStatus } from '../review/review'

/**
 * Each piece of collateral's review status, and a warning when its copy overflows, drawn in front of
 * the canvas at the frame's top-right corner.
 */
export function ReviewBadges() {
	const editor = useEditor()
	const badges = useValue(
		'review badges',
		() =>
			editor
				.getRenderingShapes()
				.filter(({ id }) => !editor.isShapeHidden(id))
				.map(({ shape }) => shape)
				.filter(isCollateral)
				.flatMap((frame) => {
					const bounds = editor.getShapePageBounds(frame)
					if (!bounds) return []
					const { x, y } = editor.pageToViewport({ x: bounds.maxX, y: bounds.minY })
					return [
						{
							id: frame.id,
							status: getStatus(frame),
							overflowing: getOverflows(editor, frame).length > 0,
							x,
							y,
						},
					]
				}),
		[editor]
	)
	return (
		<>
			{badges.map((badge) => (
				<div
					key={badge.id}
					className="review-badges"
					style={{ transform: `translate(calc(${badge.x}px - 100%), ${badge.y - 32}px)` }}
				>
					{badge.overflowing && (
						<span className="review-badge review-badge--warning">Copy overflows</span>
					)}
					<span className="review-badge">
						<span className={`dot status--${badge.status}`} aria-hidden />
						{REVIEW_LABELS[badge.status]}
					</span>
				</div>
			))}
		</>
	)
}
