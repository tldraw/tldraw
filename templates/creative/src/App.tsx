import {
	CanvasComments,
	CanvasCommentsSidebar,
	CommentingContext,
	commentToolOverrides,
	commentTools,
} from '@tldraw/commenting'
import '@tldraw/commenting/commenting.css'
import { useMemo, useState } from 'react'
import {
	Editor,
	EditorProvider,
	PageRecordType,
	TLComponents,
	Tldraw,
	commentSchemaRecords,
	defaultBindingUtils,
	defaultShapeUtils,
	useLocalStore,
	useValue,
} from 'tldraw'
import { BRAND_KITS, DEFAULT_BRAND_ID, getBrandKit } from './brand/brand-kits'
import { LookFilters } from './brand/brand-look'
import { brandToTheme, syncBrandTheme } from './brand/brand-theme'
import { Campaign, DEFAULT_LOCALE, getBrandCampaigns, hasListing } from './campaign/campaigns'
import { BrandImageShapeUtil } from './canvas/brand-image-shape'
import { CollateralTextShapeUtil } from './canvas/collateral-text-shape'
import { createCollateral, createLocaleVariants, registerArrange } from './collateral/collateral'
import { FORMATS } from './collateral/formats'
import { arrangeIntoBoard } from './layout/arrange'
import { getBrandPhotos, getPhoto } from './library/photos'
import { PHOTO_DRAG_TYPE, placePhoto } from './library/place-photo'
import { PEOPLE, currentUserId, resolveAuthor } from './people'
import { registerClientGuard, setPageShared } from './review/client-view'
import { FormatGuides, guidesOverrides } from './ui/format-guides'
import { Inspector } from './ui/inspector'
import { LibraryPanel } from './ui/library-panel'
import { ReviewBadges } from './ui/review-badges'
import { ToolBar } from './ui/tool-bar'
import { TopBar } from './ui/top-bar'

function useCommentingContext(): CommentingContext {
	const userId = useValue('user', () => currentUserId.get(), [])
	return useMemo(
		() => ({
			currentUserId: userId,
			resolveAuthor,
			getMentionSuggestions: (query: string) =>
				Object.entries(PEOPLE)
					.filter(([, p]) => p.name.toLowerCase().includes(query.toLowerCase()))
					.map(([id, p]) => ({ id, name: p.name, color: p.color })),
		}),
		[userId]
	)
}

function InFrontOfTheCanvas() {
	const commenting = useCommentingContext()
	return (
		<>
			<FormatGuides />
			<ReviewBadges />
			<CanvasComments {...commenting} />
			<CanvasCommentsSidebar {...commenting} />
		</>
	)
}

/** tldraw's own menus and panels are replaced by the studio's top bar, library and inspector. */
const components: TLComponents = {
	InFrontOfTheCanvas,
	Toolbar: ToolBar,
	MenuPanel: null,
	MainMenu: null,
	PageMenu: null,
	ActionsMenu: null,
	QuickActions: null,
	StylePanel: null,
	HelpMenu: null,
	ZoomMenu: null,
	NavigationPanel: null,
	Minimap: null,
	DebugPanel: null,
	DebugMenu: null,
	SharePanel: null,
	HelperButtons: null,
}

const shapeUtils = [BrandImageShapeUtil, CollateralTextShapeUtil]
const allShapeUtils = [
	...defaultShapeUtils.filter((util) => util.type !== 'image' && util.type !== 'text'),
	...shapeUtils,
]

const themes = { brand: brandToTheme(getBrandKit(DEFAULT_BRAND_ID)) }

// useLocalStore reloads whenever its options object changes, so it must be a stable reference.
const storeOptions = {
	persistenceKey: 'tldraw-creative-layouts',
	shapeUtils: allShapeUtils,
	bindingUtils: defaultBindingUtils,
	records: commentSchemaRecords,
	themes,
}

const SEED_FORMATS = ['social-square', 'social-story', 'web-banner']
const ROW_GAP = 160

function seedCampaignPage(editor: Editor, campaign: Campaign, showcase: boolean) {
	const photos = getBrandPhotos(campaign.brandId)
	const formats = showcase ? FORMATS : FORMATS.filter((f) => SEED_FORMATS.includes(f.id))

	let x = 0
	const frames = formats.map((format, i) => {
		const id = createCollateral(editor, {
			campaign,
			format,
			locale: DEFAULT_LOCALE,
			photo: photos[i % photos.length],
			layoutId: hasListing(campaign) ? 'listing' : undefined,
			at: { x, y: 0 },
		})
		x += format.w + ROW_GAP
		return id
	})

	if (showcase) createLocaleVariants(editor, frames[0], ['de-DE', 'fr-FR'])

	const selects = photos.slice(formats.length, formats.length + 6)
	const placed = selects.map((photo, i) => placePhoto(editor, photo, { x: -1200 + i * 10, y: 400 }))
	const boardId = arrangeIntoBoard(editor, placed, 'Selects')
	const board = boardId && editor.getShape(boardId)
	const boardBounds = board && editor.getShapePageBounds(board)
	if (board && boardBounds) {
		editor.updateShape({ id: board.id, type: board.type, x: -boardBounds.w - ROW_GAP, y: 0 })
	}
}

/**
 * Gives every campaign a page of collateral. Campaigns that already have a page are left alone, so a
 * campaign added to the kit later is seeded into an existing board.
 */
function seed(editor: Editor) {
	if (editor.isDisposed) return
	// Checked synchronously, so a second mount (React strict mode) sees the first seed and stops.
	const seeded = new Set(editor.getPages().map((page) => page.meta.campaignId))
	const firstPage = editor.getCurrentPage()
	const isNewBoard = !firstPage.meta.campaignId && seeded.size === 1
	const campaigns = [
		getBrandKit(DEFAULT_BRAND_ID),
		...BRAND_KITS.filter((kit) => kit.id !== DEFAULT_BRAND_ID),
	]
		.flatMap((kit) => getBrandCampaigns(kit.id))
		.filter((campaign) => !seeded.has(campaign.id))
	if (campaigns.length === 0) return

	editor.run(() => {
		campaigns.forEach((campaign, i) => {
			const isShowcase = isNewBoard && i === 0
			const meta = {
				brandId: campaign.brandId,
				campaignId: campaign.id,
				sharedWithClient: isShowcase,
			}
			if (isShowcase) {
				editor.updatePage({ id: firstPage.id, name: campaign.name, meta })
			} else {
				editor.createPage({ id: PageRecordType.createId(campaign.id), name: campaign.name, meta })
				editor.setCurrentPage(PageRecordType.createId(campaign.id))
			}
			seedCampaignPage(editor, campaign, isShowcase)
			editor.zoomToFit()
		})
		editor.setCurrentPage(firstPage.id)
		if (isNewBoard) setPageShared(editor, firstPage.id, true)
		editor.selectNone()
	})
	editor.zoomToFit()
}

export default function App() {
	const [editor, setEditor] = useState<Editor | null>(null)
	const store = useLocalStore(storeOptions)

	return (
		<div className="app">
			<LookFilters kits={BRAND_KITS} />
			{editor && (
				<EditorProvider editor={editor}>
					<TopBar />
				</EditorProvider>
			)}
			<div className="app__body">
				{editor && (
					<EditorProvider editor={editor}>
						<LibraryPanel />
					</EditorProvider>
				)}
				<div
					className="app__canvas"
					onDragOver={(event) => {
						if (event.dataTransfer.types.includes(PHOTO_DRAG_TYPE)) event.preventDefault()
					}}
					onDrop={(event) => {
						const photo = getPhoto(event.dataTransfer.getData(PHOTO_DRAG_TYPE))
						if (!editor || !photo) return
						event.preventDefault()
						const id = placePhoto(
							editor,
							photo,
							editor.screenToPage({ x: event.clientX, y: event.clientY })
						)
						editor.select(id)
					}}
				>
					<Tldraw
						shapeUtils={shapeUtils}
						store={store}
						themes={themes}
						tools={commentTools}
						overrides={[commentToolOverrides, guidesOverrides]}
						components={components}
						onMount={(editor) => {
							setEditor(editor)
							editor.user.updateUserPreferences({ colorScheme: 'dark' })
							const disposers = [
								syncBrandTheme(editor),
								registerClientGuard(editor),
								registerArrange(editor),
							]
							seed(editor)
							return () => disposers.forEach((dispose) => dispose())
						}}
					/>
				</div>
				{editor && (
					<EditorProvider editor={editor}>
						<Inspector />
					</EditorProvider>
				)}
			</div>
		</div>
	)
}
