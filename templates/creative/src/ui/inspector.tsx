import { ReactNode, useState } from 'react'
import {
	TLFrameShape,
	TLImageShape,
	TLShape,
	renderPlaintextFromRichText,
	useEditor,
	useValue,
} from 'tldraw'
import { getBrandKit } from '../brand/brand-kits'
import { getPageBrandId } from '../brand/brand-theme'
import { CopyKey, LOCALES, Locale, getCampaign, hasListing } from '../campaign/campaigns'
import { getPageCampaign } from '../campaign/page-campaign'
import {
	createLocaleVariants,
	getCopyKeys,
	getCollateralMeta,
	getCollateralPhoto,
	getOverflows,
	isCollateral,
	setCopy,
	setLayout,
} from '../collateral/collateral'
import { getFormat } from '../collateral/formats'
import { LAYOUTS } from '../collateral/layouts'
import { exportFramePng } from '../export/export-png'
import { Photo, getPhoto } from '../library/photos'
import { PEOPLE, currentUserId, resolveAuthor } from '../people'
import {
	REVIEW_LABELS,
	ReviewStatus,
	STATUSES_BY_ROLE,
	getReview,
	getStatus,
	setReviewStatus,
} from '../review/review'

const COPY_ROWS: Record<CopyKey, number> = {
	headline: 2,
	body: 3,
	cta: 1,
	price: 1,
	address: 1,
	facts: 1,
}

const COPY_LABELS: Record<CopyKey, string> = {
	headline: 'Headline',
	body: 'Body',
	cta: 'Call to action',
	price: 'Price',
	address: 'Address',
	facts: 'Key facts',
}

function Section({
	title,
	aside,
	children,
}: {
	title: string
	aside?: ReactNode
	children: ReactNode
}) {
	return (
		<section className="inspector__section">
			<h3 className="inspector__heading">
				{title}
				{aside}
			</h3>
			<div className="inspector__body">{children}</div>
		</section>
	)
}

function StatusDot({ status }: { status: ReviewStatus }) {
	return <span className={`dot status--${status}`} aria-hidden />
}

function useRole() {
	const userId = useValue('user', () => currentUserId.get(), [])
	return { userId, role: PEOPLE[userId]?.role ?? 'team' }
}

function StatusControl({ frames }: { frames: TLFrameShape[] }) {
	const editor = useEditor()
	const { userId, role } = useRole()
	const current = frames.length === 1 ? getStatus(frames[0]) : undefined
	return (
		<div className="segmented segmented--full" role="group" aria-label="Review status">
			{STATUSES_BY_ROLE[role].map((status) => (
				<button
					key={status}
					className="segmented__option"
					aria-pressed={current === status}
					onClick={() =>
						setReviewStatus(
							editor,
							frames.map((f) => f.id),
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

function PhotoCredit({ photo }: { photo: Photo }) {
	return (
		<p className="credit">
			Photo by{' '}
			<a href={photo.photographerUrl} target="_blank" rel="noreferrer">
				{photo.photographer}
			</a>{' '}
			on{' '}
			<a href={photo.pexelsUrl} target="_blank" rel="noreferrer">
				Pexels
			</a>
		</p>
	)
}

function CopyField({
	frame,
	copyKey,
	overflowing,
}: {
	frame: TLFrameShape
	copyKey: CopyKey
	overflowing: boolean
}) {
	const editor = useEditor()
	const { role } = useRole()
	const text = useValue(
		'copy text',
		() => {
			for (const id of editor.getSortedChildIdsForParent(frame.id)) {
				const child = editor.getShape(id)
				if (child?.type === 'text' && child.meta.copyKey === copyKey) {
					return renderPlaintextFromRichText(editor, child.props.richText)
				}
			}
			return ''
		},
		[editor, frame.id, copyKey]
	)
	return (
		<label className="copy-field" data-overflowing={overflowing || undefined}>
			<span className="copy-field__label">
				{COPY_LABELS[copyKey]}
				{overflowing && <span className="copy-field__warning">Overflows</span>}
			</span>
			<textarea
				value={text}
				readOnly={role === 'client'}
				rows={COPY_ROWS[copyKey]}
				onChange={(e) => setCopy(editor, frame, copyKey, e.target.value)}
			/>
		</label>
	)
}

function LocaleVariants({ frame }: { frame: TLFrameShape }) {
	const editor = useEditor()
	const meta = getCollateralMeta(frame)
	const existing = useValue(
		'existing locales',
		() =>
			new Set(
				editor
					.getCurrentPageShapes()
					.filter(isCollateral)
					.map(getCollateralMeta)
					.filter((m) => m.campaignId === meta.campaignId && m.formatId === meta.formatId)
					.map((m) => m.locale)
			),
		[editor, meta.campaignId, meta.formatId]
	)
	const [chosen, setChosen] = useState<Locale[]>([])
	const selected = chosen.filter((locale) => !existing.has(locale))

	return (
		<Section title="Localise">
			<div className="locales">
				{(Object.keys(LOCALES) as Locale[]).map((locale) => {
					const has = existing.has(locale)
					const on = has || selected.includes(locale)
					return (
						<button
							key={locale}
							className="locale-chip"
							aria-pressed={on}
							data-current={locale === meta.locale || undefined}
							disabled={has}
							title={has ? `${LOCALES[locale].label} already exists` : LOCALES[locale].label}
							onClick={() =>
								setChosen((list) =>
									list.includes(locale) ? list.filter((l) => l !== locale) : [...list, locale]
								)
							}
						>
							{LOCALES[locale].short}
						</button>
					)
				})}
			</div>
			<button
				className="button button--full"
				disabled={selected.length === 0}
				onClick={() => {
					const ids = createLocaleVariants(editor, frame.id, selected)
					setChosen([])
					editor.select(frame.id, ...ids)
					editor.zoomToSelection({ animation: { duration: 300 } })
				}}
			>
				Create variants
			</button>
		</Section>
	)
}

function PhotoLook({ frame, lookName }: { frame: TLFrameShape; lookName: string }) {
	const editor = useEditor()
	const { role } = useRole()
	const original = frame.meta.look === 'original'
	const setOriginal = (value: boolean) =>
		editor.updateShape<TLFrameShape>({
			id: frame.id,
			type: 'frame',
			meta: { ...frame.meta, look: value ? 'original' : 'brand' },
		})
	return (
		<div className="segmented segmented--full" role="group" aria-label="Photo look">
			<button
				className="segmented__option"
				aria-pressed={!original}
				disabled={role !== 'team'}
				onClick={() => setOriginal(false)}
			>
				{lookName}
			</button>
			<button
				className="segmented__option"
				aria-pressed={original}
				disabled={role !== 'team'}
				onClick={() => setOriginal(true)}
			>
				Original
			</button>
		</div>
	)
}

function LayoutPicker({ frame }: { frame: TLFrameShape }) {
	const editor = useEditor()
	const { role } = useRole()
	const meta = getCollateralMeta(frame)
	const campaign = getCampaign(meta.campaignId)
	const current = meta.layoutId ?? (campaign && getBrandKit(campaign.brandId).style.layout)
	const layouts = LAYOUTS.filter(
		(layout) => !layout.needsListing || (campaign && hasListing(campaign))
	)
	return (
		<Section title="Layout">
			<div className="segmented segmented--grid" role="group" aria-label="Layout">
				{layouts.map((layout) => (
					<button
						key={layout.id}
						className="segmented__option"
						aria-pressed={layout.id === current}
						disabled={role !== 'team'}
						title={layout.description}
						onClick={() => setLayout(editor, frame.id, layout.id)}
					>
						{layout.label}
					</button>
				))}
			</div>
		</Section>
	)
}

function CollateralInspector({ frame }: { frame: TLFrameShape }) {
	const editor = useEditor()
	const { role } = useRole()
	const meta = getCollateralMeta(frame)
	const campaign = getCampaign(meta.campaignId)
	const format = getFormat(meta.formatId)
	const photo = getCollateralPhoto(frame)
	const review = getReview(frame)
	const overflows = useValue('overflows', () => getOverflows(editor, frame), [editor, frame])
	const copyKeys = useValue('copy keys', () => getCopyKeys(editor, frame.id), [editor, frame.id])

	return (
		<>
			<div className="inspector__title">
				<span className="inspector__eyebrow">
					{format?.label} · {format?.w}×{format?.h}
				</span>
				<span>
					{campaign?.name} <span className="locale-tag">{LOCALES[meta.locale].short}</span>
				</span>
			</div>

			<Section title="Review">
				<StatusControl frames={[frame]} />
				<p className="inspector__hint">
					{review
						? `${REVIEW_LABELS[review.status]} by ${resolveAuthor(review.by).name}, ${new Date(review.at).toLocaleString()}`
						: 'Draft. Mark it ready when it’s ready for the client.'}
				</p>
			</Section>

			<LayoutPicker frame={frame} />

			<Section
				title="Copy"
				aside={
					overflows.length > 0 && (
						<span className="inspector__badge inspector__badge--warning">
							{overflows.length} overflowing
						</span>
					)
				}
			>
				{copyKeys.map((key) => (
					<CopyField key={key} frame={frame} copyKey={key} overflowing={overflows.includes(key)} />
				))}
			</Section>

			{role === 'team' && <LocaleVariants frame={frame} />}

			<Section title="Photo">
				{campaign && <PhotoLook frame={frame} lookName={getBrandKit(campaign.brandId).look.name} />}
				{photo ? <PhotoCredit photo={photo} /> : <p className="inspector__hint">No photo</p>}
			</Section>

			<div className="inspector__actions">
				<button
					className="button button--primary button--full"
					onClick={() => exportFramePng(editor, frame)}
				>
					Download PNG
				</button>
			</div>
		</>
	)
}

function PhotoInspector({ image }: { image: TLImageShape }) {
	const photo = getPhoto(image.meta.photoId as string | undefined)
	if (!photo)
		return <Section title="Image">{<p className="inspector__hint">Uploaded image</p>}</Section>
	return (
		<>
			<div className="inspector__preview">
				<img src={photo.thumb} alt={photo.alt} />
			</div>
			<Section title="Photo">
				<p className="inspector__text">{photo.alt}</p>
				<PhotoCredit photo={photo} />
			</Section>
		</>
	)
}

function CampaignOverview() {
	const editor = useEditor()
	const brandId = useValue('brand', () => getPageBrandId(editor), [editor])
	const kit = getBrandKit(brandId)
	const campaign = useValue('campaign', () => getPageCampaign(editor), [editor])
	const frames = useValue('collateral', () => editor.getCurrentPageShapes().filter(isCollateral), [
		editor,
	])
	const counts: Partial<Record<ReviewStatus, number>> = {}
	for (const frame of frames) counts[getStatus(frame)] = (counts[getStatus(frame)] ?? 0) + 1
	const locales = new Set(frames.map((frame) => getCollateralMeta(frame).locale))

	return (
		<>
			<div className="inspector__title">
				<span className="inspector__eyebrow">{kit.name}</span>
				<span>{campaign.name}</span>
			</div>
			<Section title="Collateral" aside={<span className="inspector__count">{frames.length}</span>}>
				<ul className="legend">
					{(Object.keys(REVIEW_LABELS) as ReviewStatus[]).map((status) => (
						<li key={status} className="legend__row">
							<StatusDot status={status} />
							<span>{REVIEW_LABELS[status]}</span>
							<span className="legend__count">{counts[status] ?? 0}</span>
						</li>
					))}
				</ul>
			</Section>
			<Section title="Locales">
				<div className="locales">
					{(Object.keys(LOCALES) as Locale[]).map((locale) => (
						<span key={locale} className="locale-chip" aria-pressed={locales.has(locale)}>
							{LOCALES[locale].short}
						</span>
					))}
				</div>
			</Section>
			<p className="inspector__hint inspector__hint--padded">
				Select a piece of collateral to review it, edit its copy, or create locale variants.
			</p>
		</>
	)
}

export function Inspector() {
	const editor = useEditor()
	const selected = useValue('selected', () => editor.getSelectedShapes(), [editor])
	const frames = selected.filter(isCollateral)
	const only: TLShape | undefined = selected.length === 1 ? selected[0] : undefined

	return (
		<aside className="inspector">
			{selected.length === 0 && <CampaignOverview />}
			{only && isCollateral(only) && <CollateralInspector frame={only} />}
			{only?.type === 'image' && <PhotoInspector image={only as TLImageShape} />}
			{frames.length > 1 && (
				<Section title={`${frames.length} pieces selected`}>
					<StatusControl frames={frames} />
				</Section>
			)}
			{only && !isCollateral(only) && only.type !== 'image' && (
				<p className="inspector__hint inspector__hint--padded">
					Select a piece of collateral or a photo to inspect it.
				</p>
			)}
		</aside>
	)
}
