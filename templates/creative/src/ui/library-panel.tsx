import { useState } from 'react'
import { DefaultColorStyle, DefaultFontStyle, toRichText, useEditor, useValue } from 'tldraw'
import { BrandKit, getBrandKit, getMarkUrl } from '../brand/brand-kits'
import { lookFilterId } from '../brand/brand-look'
import { BRAND_SLOTS, getPageBrandId } from '../brand/brand-theme'
import { DEFAULT_LOCALE } from '../campaign/campaigns'
import { getPageCampaign } from '../campaign/page-campaign'
import { createCollateral, isCollateral, nextFreeSpot } from '../collateral/collateral'
import { FORMATS, Format } from '../collateral/formats'
import { PHOTOS, getBrandPhotos } from '../library/photos'
import { PHOTO_DRAG_TYPE, placePhoto } from '../library/place-photo'

type Tab = 'photos' | 'brand' | 'formats'

function PhotosTab({ kit }: { kit: BrandKit }) {
	const editor = useEditor()
	const [scope, setScope] = useState<'brand' | 'all'>('brand')
	const photos = scope === 'brand' ? getBrandPhotos(kit.id) : PHOTOS

	return (
		<>
			<div className="library__filters">
				<div className="segmented" role="group" aria-label="Photos to show">
					<button
						className="segmented__option"
						aria-pressed={scope === 'brand'}
						onClick={() => setScope('brand')}
					>
						Approved for {kit.name}
					</button>
					<button
						className="segmented__option"
						aria-pressed={scope === 'all'}
						onClick={() => setScope('all')}
					>
						All
					</button>
				</div>
			</div>
			<div className="photo-grid">
				{photos.map((photo) => (
					<button
						key={photo.id}
						className="photo-grid__item"
						style={{ aspectRatio: `${photo.w} / ${photo.h}`, background: photo.avgColor }}
						draggable
						onDragStart={(event) => event.dataTransfer.setData(PHOTO_DRAG_TYPE, photo.id)}
						onClick={() => {
							const id = placePhoto(editor, photo)
							editor.select(id)
							editor.zoomToSelection({ animation: { duration: 200 } })
						}}
						title={`${photo.alt}\nPhoto by ${photo.photographer} on Pexels`}
					>
						<img src={photo.thumb} alt={photo.alt} loading="lazy" />
						<span className="photo-grid__credit">{photo.photographer}</span>
					</button>
				))}
			</div>
			<p className="library__footnote">
				Photos from{' '}
				<a href="https://www.pexels.com" target="_blank" rel="noreferrer">
					Pexels
				</a>
				. Click to place, or drag onto the canvas.
			</p>
		</>
	)
}

function PhotographySection({ kit }: { kit: BrandKit }) {
	const photo = getBrandPhotos(kit.id)[0]
	return (
		<section className="brand__section">
			<h3 className="library__heading">Photography</h3>
			<div className="look">
				{photo && (
					<div className="look__compare">
						<figure>
							<img src={photo.thumb} alt={photo.alt} />
							<figcaption>Original</figcaption>
						</figure>
						<figure>
							<img src={photo.thumb} alt="" style={{ filter: `url(#${lookFilterId(kit)})` }} />
							<figcaption>{kit.look.name}</figcaption>
						</figure>
					</div>
				)}
				<span className="look__name">{kit.look.name}</span>
				<p className="look__description">{kit.look.description} Applied to photos in collateral.</p>
			</div>
		</section>
	)
}

function BrandTab({ kit }: { kit: BrandKit }) {
	const editor = useEditor()
	const hasSelection = useValue('has selection', () => editor.getSelectedShapeIds().length > 0, [
		editor,
	])

	const addText = (font: 'serif' | 'sans', text: string) => {
		const at = nextFreeSpot(editor)
		editor.createShape({
			type: 'text',
			x: at.x,
			y: at.y,
			props: { richText: toRichText(text), font, size: font === 'serif' ? 'xl' : 'm' },
		})
	}

	return (
		<div className="brand">
			<section className="brand__section">
				<h3 className="library__heading">Logo</h3>
				<div className="brand__logos">
					{[kit.colors.primary.hex, kit.colors.ink.hex].map((hex) => (
						<div key={hex} className="brand__logo" style={{ background: kit.colors.paper.hex }}>
							<img src={getMarkUrl(kit, hex)} alt="" />
							<span style={{ fontFamily: kit.fonts.heading.fontFamily, color: hex }}>
								{kit.name}
							</span>
						</div>
					))}
					<div className="brand__logo" style={{ background: kit.colors.primary.hex }}>
						<img src={getMarkUrl(kit, '#ffffff')} alt="" />
						<span style={{ fontFamily: kit.fonts.heading.fontFamily, color: '#fff' }}>
							{kit.name}
						</span>
					</div>
				</div>
				<p className="library__footnote">{kit.tagline}</p>
			</section>

			<section className="brand__section">
				<h3 className="library__heading">Colour</h3>
				<div className="brand__swatches">
					{(Object.keys(BRAND_SLOTS) as (keyof typeof BRAND_SLOTS)[]).map((role) => {
						const color = kit.colors[role]
						return (
							<button
								key={role}
								className="swatch"
								disabled={!hasSelection}
								title={hasSelection ? `Apply ${color.name}` : 'Select shapes to apply a colour'}
								onClick={() =>
									editor.setStyleForSelectedShapes(DefaultColorStyle, BRAND_SLOTS[role])
								}
							>
								<span className="swatch__chip" style={{ background: color.hex }} />
								<span className="swatch__name">{color.name}</span>
								<span className="swatch__hex">{color.hex.toUpperCase()}</span>
							</button>
						)
					})}
				</div>
			</section>

			<PhotographySection kit={kit} />

			<section className="brand__section">
				<h3 className="library__heading">Type</h3>
				{(
					[
						['serif', 'Heading', kit.fonts.heading.fontFamily],
						['sans', 'Body', kit.fonts.body.fontFamily],
					] as const
				).map(([font, label, family]) => (
					<button
						key={font}
						className="type-sample"
						onClick={() => {
							if (hasSelection) editor.setStyleForSelectedShapes(DefaultFontStyle, font)
							else addText(font, label === 'Heading' ? kit.tagline : 'Body copy')
						}}
					>
						<span className="type-sample__specimen" style={{ fontFamily: family }}>
							Aa
						</span>
						<span>
							<span className="type-sample__label">{label}</span>
							<span className="type-sample__family">{family.split(',')[0].replace(/'/g, '')}</span>
						</span>
					</button>
				))}
			</section>
		</div>
	)
}

function FormatsTab({ kit }: { kit: BrandKit }) {
	const editor = useEditor()
	const campaign = useValue('campaign', () => getPageCampaign(editor), [editor])

	const create = (format: Format) => {
		const used = new Set(
			editor
				.getCurrentPageShapes()
				.filter(isCollateral)
				.map((frame) => frame.meta.photoId)
		)
		const photos = getBrandPhotos(kit.id)
		const photo = photos.find((p) => !used.has(p.id)) ?? photos[0]
		const id = createCollateral(editor, { campaign, format, locale: DEFAULT_LOCALE, photo })
		editor.select(id)
		editor.zoomToSelection({ animation: { duration: 200 } })
	}

	const channels = Array.from(new Set(FORMATS.map((format) => format.channel)))
	return (
		<>
			{channels.map((channel) => (
				<section key={channel}>
					<h3 className="library__heading">{channel}</h3>
					{FORMATS.filter((format) => format.channel === channel).map((format) => {
						const scale = 28 / Math.max(format.w, format.h)
						return (
							<button key={format.id} className="format-row" onClick={() => create(format)}>
								<span className="format-row__glyph">
									<span style={{ width: format.w * scale, height: format.h * scale }} />
								</span>
								<span className="format-row__label">{format.label}</span>
								<span className="format-row__size">
									{format.w}×{format.h}
								</span>
							</button>
						)
					})}
				</section>
			))}
			<p className="library__footnote">
				New collateral uses the {campaign.name} copy and an approved photo you haven’t used yet.
			</p>
		</>
	)
}

export function LibraryPanel() {
	const editor = useEditor()
	const [tab, setTab] = useState<Tab>('photos')
	const brandId = useValue('brand', () => getPageBrandId(editor), [editor])
	const kit = getBrandKit(brandId)

	return (
		<aside className="library">
			<nav className="library__tabs" aria-label="Library">
				{(
					[
						['photos', 'Photos'],
						['brand', 'Brand'],
						['formats', 'Formats'],
					] as const
				).map(([id, label]) => (
					<button
						key={id}
						className="library__tab"
						aria-pressed={tab === id}
						onClick={() => setTab(id)}
					>
						{label}
					</button>
				))}
			</nav>
			<div className="library__content">
				{tab === 'photos' && <PhotosTab kit={kit} />}
				{tab === 'brand' && <BrandTab kit={kit} />}
				{tab === 'formats' && <FormatsTab kit={kit} />}
			</div>
		</aside>
	)
}
