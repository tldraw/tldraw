import { ReactNode, useState } from 'react'
import { Editor, TLImageShape, TLShape, useEditor, useValue } from 'tldraw'
import { getBrandKit } from '../brand/brand-kits'
import { generateVariations } from '../generate/generate'
import { arrangeIntoBoard } from '../layout/arrange'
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

function getImageSrc(editor: Editor, shape: TLImageShape) {
	const asset = shape.props.assetId ? editor.getAsset(shape.props.assetId) : undefined
	return asset?.type === 'image' ? (asset.props.src ?? undefined) : undefined
}

function Section({ title, children }: { title: string; children: ReactNode }) {
	return (
		<section className="inspector__section">
			<h3 className="inspector__heading">{title}</h3>
			<div className="inspector__body">{children}</div>
		</section>
	)
}

function StatusDot({ status }: { status: ReviewStatus }) {
	return <span className={`dot status--${status}`} aria-hidden />
}

function StatusControl({ shapes, role }: { shapes: TLShape[]; role: 'team' | 'client' }) {
	const editor = useEditor()
	const userId = useValue('user', () => currentUserId.get(), [])
	const current = shapes.length === 1 ? getReview(shapes[0])?.status : undefined
	return (
		<div className="segmented segmented--full" role="group" aria-label="Review status">
			{STATUSES_BY_ROLE[role].map((status: ReviewStatus) => (
				<button
					key={status}
					className="segmented__option"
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
					<StatusDot status={status} />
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
		<Section title="This page">
			<ul className="legend">
				{(Object.keys(REVIEW_LABELS) as ReviewStatus[]).map((status) => (
					<li key={status} className="legend__row">
						<StatusDot status={status} />
						<span>{REVIEW_LABELS[status]}</span>
						<span className="legend__count">{counts[status] ?? 0}</span>
					</li>
				))}
			</ul>
			<p className="inspector__hint">Select an asset to review it and see where it came from.</p>
		</Section>
	)
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
	return (
		<dl className="facts">
			{rows.map(([label, value]) => (
				<div key={label} className="facts__row">
					<dt>{label}</dt>
					<dd>{value}</dd>
				</div>
			))}
		</dl>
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
			<aside className="inspector tl-theme__light">
				<PageSummary />
			</aside>
		)
	}

	if (!only) {
		return (
			<aside className="inspector tl-theme__light">
				<Section title={`${images.length} assets`}>
					<StatusControl shapes={images} role={role} />
				</Section>
				{role === 'team' && (
					<Section title="Layout">
						<button
							className="button button--full"
							onClick={() =>
								arrangeIntoBoard(
									editor,
									images.map((s) => s.id),
									`Board ${new Date().toLocaleDateString()}`
								)
							}
						>
							Arrange into board
						</button>
					</Section>
				)}
			</aside>
		)
	}

	const provenance = getProvenance(only)
	const review = getReview(only)
	const src = getImageSrc(editor, only)

	return (
		<aside className="inspector tl-theme__light">
			{src && (
				<div className="inspector__preview">
					<img src={src} alt={provenance?.prompt ?? ''} />
				</div>
			)}

			<Section title="Review">
				<StatusControl shapes={[only]} role={role} />
				{review && review.status !== 'candidate' && (
					<p className="inspector__hint">
						{REVIEW_LABELS[review.status]} by {resolveAuthor(review.by).name},{' '}
						{new Date(review.at).toLocaleString()}
					</p>
				)}
			</Section>

			<Section title="Provenance">
				{provenance ? (
					<>
						<blockquote className="inspector__prompt">{provenance.prompt}</blockquote>
						<Facts
							rows={[
								['Brand', getBrandKit(provenance.brandId).name],
								['Model', provenance.model],
								['Seed', String(provenance.seed)],
								['By', resolveAuthor(provenance.generatedBy).name],
								['When', new Date(provenance.generatedAt).toLocaleString()],
							]}
						/>
					</>
				) : (
					<p className="inspector__hint">Uploaded, not generated.</p>
				)}
			</Section>

			{lineage.length > 0 && (
				<Section title="Variation of">
					<ol className="lineage">
						{lineage.map((ancestor, i) => {
							const ancestorSrc = isImage(ancestor) ? getImageSrc(editor, ancestor) : undefined
							return (
								<li key={ancestor.id}>
									<button
										className="lineage__item"
										onClick={() => {
											editor.select(ancestor.id)
											editor.zoomToSelection({ animation: { duration: 200 } })
										}}
									>
										{ancestorSrc && <img src={ancestorSrc} alt="" />}
										<span>Round {lineage.length - i}</span>
										<span className="mono">seed {getProvenance(ancestor)?.seed ?? '—'}</span>
									</button>
								</li>
							)
						})}
					</ol>
				</Section>
			)}

			{role === 'team' && (
				<div className="inspector__actions">
					<button
						className="button button--primary button--full"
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
				</div>
			)}
		</aside>
	)
}
