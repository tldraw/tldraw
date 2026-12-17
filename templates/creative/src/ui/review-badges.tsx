import { useEditor, useValue } from 'tldraw'
import { REVIEW_LABELS, getReview, isImage } from '../review/asset-meta'

/**
 * A status label on every reviewed asset in view, drawn in front of the canvas at each image's
 * top-left corner. Candidates get no badge, to keep large boards readable.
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
				.filter(isImage)
				.flatMap((shape) => {
					const status = getReview(shape)?.status
					const bounds = editor.getShapePageBounds(shape)
					if (!status || status === 'candidate' || !bounds) return []
					const { x, y } = editor.pageToViewport(bounds.point)
					return [{ id: shape.id, status, x, y }]
				}),
		[editor]
	)
	return (
		<>
			{badges.map((badge) => (
				<div
					key={badge.id}
					className="review-badge"
					style={{ transform: `translate(${badge.x + 8}px, ${badge.y + 8}px)` }}
				>
					<span className={`dot status--${badge.status}`} aria-hidden />
					{REVIEW_LABELS[badge.status]}
				</div>
			))}
		</>
	)
}
