import { Editor, TLShape, TLShapeId } from 'tldraw'
import { isCollateral } from '../collateral/collateral'

export type ReviewStatus = 'draft' | 'ready' | 'approved' | 'changes'

export interface Review {
	status: ReviewStatus
	by: string
	at: number
}

export const REVIEW_LABELS: Record<ReviewStatus, string> = {
	draft: 'Draft',
	ready: 'Ready for review',
	approved: 'Approved',
	changes: 'Changes requested',
}

/** The team moves work to review; only the client approves or sends it back. */
export const STATUSES_BY_ROLE: Record<'team' | 'client', ReviewStatus[]> = {
	team: ['draft', 'ready'],
	client: ['approved', 'changes'],
}

export function getReview(shape: TLShape): Review | undefined {
	return shape.meta.review as Review | undefined
}

export function getStatus(shape: TLShape): ReviewStatus {
	return getReview(shape)?.status ?? 'draft'
}

export function setReviewStatus(
	editor: Editor,
	ids: TLShapeId[],
	status: ReviewStatus,
	by: string
) {
	const review: Review = { status, by, at: Date.now() }
	editor.updateShapes(
		ids
			.map((id) => editor.getShape(id))
			.filter(isCollateral)
			.map((shape) => ({
				id: shape.id,
				type: shape.type,
				meta: { ...shape.meta, review: { ...review } },
			}))
	)
}
