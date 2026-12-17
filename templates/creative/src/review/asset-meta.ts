import { Editor, JsonObject, TLImageShape, TLShape, TLShapeId } from 'tldraw'

/** Where a generated asset came from. Stored on the image shape's `meta.provenance`. */
export interface Provenance {
	prompt: string
	model: string
	provider: string
	seed: number
	brandId: string
	/** The image this one is a variation of. */
	parentId: TLShapeId | null
	generatedBy: string
	generatedAt: number
}

export type ReviewStatus = 'candidate' | 'picked' | 'approved' | 'changes' | 'rejected'

/** Review state, stored on the image shape's `meta.review`. */
export interface Review {
	status: ReviewStatus
	by: string
	at: number
}

export const REVIEW_LABELS: Record<ReviewStatus, string> = {
	candidate: 'Candidate',
	picked: 'Picked',
	approved: 'Approved',
	changes: 'Changes requested',
	rejected: 'Rejected',
}

/** Which statuses each role can set. The team shortlists; the client signs off. */
export const STATUSES_BY_ROLE: Record<'team' | 'client', ReviewStatus[]> = {
	team: ['candidate', 'picked', 'rejected'],
	client: ['approved', 'changes'],
}

export function isImage(shape: TLShape | undefined): shape is TLImageShape {
	return shape?.type === 'image'
}

export function getProvenance(shape: TLShape): Provenance | undefined {
	return shape.meta.provenance as Provenance | undefined
}

export function getReview(shape: TLShape): Review | undefined {
	return shape.meta.review as Review | undefined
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
			.filter(isImage)
			.map((shape) => ({
				id: shape.id,
				type: shape.type,
				meta: { ...shape.meta, review: review as unknown as JsonObject },
			}))
	)
}

/** The chain of images an asset was generated from, oldest first. */
export function getLineage(editor: Editor, shape: TLShape): TLShape[] {
	const chain: TLShape[] = []
	let parentId = getProvenance(shape)?.parentId
	while (parentId) {
		const parent = editor.getShape(parentId)
		if (!parent || chain.includes(parent)) break
		chain.unshift(parent)
		parentId = getProvenance(parent)?.parentId
	}
	return chain
}
