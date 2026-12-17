import { useState } from 'react'
import { TLShape, useEditor, useValue } from 'tldraw'
import { getBrandKit } from '../brand/brand-kits'
import { generateVariations } from '../generate/generate'
import { PEOPLE, currentUserId, resolveAuthor } from '../people'
import {
	REVIEW_LABELS,
	ReviewStatus,
	STATUSES_BY_ROLE,
	getLineage,
	getProvenance,
	getReview,
	isImage,
	setReviewStatus,
} from '../review/asset-meta'

function StatusButtons({ shapes, role }: { shapes: TLShape[]; role: 'team' | 'client' }) {
	const editor = useEditor()
	const userId = useValue('user', () => currentUserId.get(), [])
	const current = shapes.length === 1 ? getReview(shapes[0])?.status : undefined
	return (
		<div className="inspector__buttons">
			{STATUSES_BY_ROLE[role].map((status: ReviewStatus) => (
				<button
					key={status}
					aria-pressed={current === status}
					onClick={() =>
						setReviewStatus(
							editor,
							shapes.map((s) => s.id),
							status,
							userId
						)
					}
				>
					{REVIEW_LABELS[status]}
				</button>
			))}
		</div>
	)
}

function PageSummary() {
	const editor = useEditor()
	const counts = useValue(
		'status counts',
		() => {
			const result: Partial<Record<ReviewStatus, number>> = {}
			for (const shape of editor.getCurrentPageShapes()) {
				const status = getReview(shape)?.status
				if (status) result[status] = (result[status] ?? 0) + 1
			}
			return result
		},
		[editor]
	)
	return (
		<section className="inspector__section">
			<h3>This page</h3>
			<dl className="inspector__facts">
				{(Object.keys(REVIEW_LABELS) as ReviewStatus[]).map((status) => (
					<div key={status}>
						<dt>{REVIEW_LABELS[status]}</dt>
						<dd>{counts[status] ?? 0}</dd>
					</div>
				))}
			</dl>
			<p className="inspector__hint">Select an asset to see where it came from and review it.</p>
		</section>
	)
}

export function Inspector() {
	const editor = useEditor()
	const userId = useValue('user', () => currentUserId.get(), [])
	const role = PEOPLE[userId]?.role ?? 'team'
	const images = useValue('selected images', () => editor.getSelectedShapes().filter(isImage), [
		editor,
	])
	const only = images.length === 1 ? images[0] : undefined
	const lineage = useValue('lineage', () => (only ? getLineage(editor, only) : []), [editor, only])
	const [busy, setBusy] = useState(false)

	if (images.length === 0) {
		return (
			<aside className="inspector">
				<PageSummary />
			</aside>
		)
	}

	if (!only) {
		return (
			<aside className="inspector">
				<section className="inspector__section">
					<h3>{images.length} assets</h3>
					<StatusButtons shapes={images} role={role} />
				</section>
			</aside>
		)
	}

	const provenance = getProvenance(only)
	const review = getReview(only)

	return (
		<aside className="inspector">
			<section className="inspector__section">
				<h3>Review</h3>
				{review && (
					<p className={`status status--${review.status}`}>
						{REVIEW_LABELS[review.status]} · {resolveAuthor(review.by).name} ·{' '}
						{new Date(review.at).toLocaleString()}
					</p>
				)}
				<StatusButtons shapes={[only]} role={role} />
			</section>

			{provenance ? (
				<section className="inspector__section">
					<h3>Provenance</h3>
					<dl className="inspector__facts">
						<div>
							<dt>Prompt</dt>
							<dd>{provenance.prompt}</dd>
						</div>
						<div>
							<dt>Model</dt>
							<dd>{provenance.model}</dd>
						</div>
						<div>
							<dt>Seed</dt>
							<dd>{provenance.seed}</dd>
						</div>
						<div>
							<dt>Brand</dt>
							<dd>{getBrandKit(provenance.brandId).name}</dd>
						</div>
						<div>
							<dt>Generated</dt>
							<dd>
								{resolveAuthor(provenance.generatedBy).name},{' '}
								{new Date(provenance.generatedAt).toLocaleString()}
							</dd>
						</div>
					</dl>
					{lineage.length > 0 && (
						<>
							<h4>Variation of</h4>
							<ol className="inspector__lineage">
								{lineage.map((ancestor, i) => (
									<li key={ancestor.id}>
										<button
											onClick={() => {
												editor.select(ancestor.id)
												editor.zoomToSelection({ animation: { duration: 200 } })
											}}
										>
											Round {i + 1}: seed {getProvenance(ancestor)?.seed ?? '—'}
										</button>
									</li>
								))}
							</ol>
						</>
					)}
				</section>
			) : (
				<section className="inspector__section">
					<h3>Provenance</h3>
					<p className="inspector__hint">Uploaded, not generated.</p>
				</section>
			)}

			{role === 'team' && (
				<section className="inspector__section">
					<button
						disabled={busy}
						onClick={async () => {
							setBusy(true)
							try {
								await generateVariations(editor, only.id, 4, userId)
							} finally {
								setBusy(false)
							}
						}}
					>
						{busy ? 'Generating…' : 'Generate 4 variations'}
					</button>
				</section>
			)}
		</aside>
	)
}
