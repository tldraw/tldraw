import { McpClusterSummary, ThumbnailShapeMeasurement } from '@tldraw/dotcom-shared'
import {
	BoxModel,
	Editor,
	Geometry2d,
	OverlayUtil,
	Rectangle2d,
	TLCursorType,
	TLOverlay,
	computed,
	createDebugValue,
} from 'tldraw'
import { measureShapeForMcp } from '../../../utils/boardCapture'
import { readMeasuredPage } from '../../utils/tabRender'

export const mcpClusterViewFlag = createDebugValue('mcpClusterView', { defaults: { all: false } })

type MeasuredClusterSummary = Omit<McpClusterSummary, 'bounds'> & { bounds: BoxModel }

interface TLMcpClusterOverlay extends TLOverlay {
	// The tag is a fixed size on screen, so its page-space hit area follows the zoom.
	props: MeasuredClusterSummary & { zoom: number }
}

const PADDING = 8
const FONT_SIZE = 11
const TAG_HEIGHT = 18
const TAG_PADDING = 6
const BUTTON_WIDTH = 72
const BUTTON_LABEL = 'Log cluster'

function readCurrentPage(editor: Editor, clusterIds: readonly string[]) {
	const page = editor.getCurrentPage()
	const ids = [...editor.getPageShapeIds(page.id)]
	const measurements: Record<string, ThumbnailShapeMeasurement> = {}
	for (const id of ids) {
		const measurement = measureShapeForMcp(editor, id)
		if (measurement) measurements[id] = measurement
	}
	return readMeasuredPage(editor, page, ids, measurements, clusterIds)
}

/** Debug view of the clusters get_page_info reports for the current page. */
export class McpClusterOverlayUtil extends OverlayUtil<TLMcpClusterOverlay> {
	static override type = 'mcp-cluster'
	// Below the built-in overlays, so selection and handles paint over it.
	override options = { zIndex: 50 }

	// The manager rebuilds every util's overlays together, on each brush or hover change. Clustering
	// is O(n²), so it is kept in a signal of its own that only shape and binding changes invalidate.
	private readonly clusters$ = computed<MeasuredClusterSummary[]>('mcp clusters', () =>
		readCurrentPage(this.editor, []).clusters.flatMap(({ bounds, ...cluster }) =>
			bounds ? { ...cluster, bounds } : []
		)
	)

	private readonly overlays$ = computed<TLMcpClusterOverlay[]>('mcp cluster overlays', () => {
		const zoom = this.editor.getZoomLevel()
		return this.clusters$.get().map((cluster) => ({
			id: `mcp-cluster:${cluster.id}`,
			type: 'mcp-cluster',
			props: { ...cluster, zoom },
		}))
	})

	override isActive(): boolean {
		return mcpClusterViewFlag.get()
	}

	override getOverlays(): TLMcpClusterOverlay[] {
		return this.overlays$.get()
	}

	/** The "Log cluster" button, which is the only part of a cluster that takes clicks. */
	override getGeometry({ props }: TLMcpClusterOverlay): Geometry2d {
		const px = 1 / props.zoom
		return new Rectangle2d({
			x: props.bounds.x - PADDING * px,
			y: props.bounds.y - (PADDING + TAG_HEIGHT) * px,
			width: BUTTON_WIDTH * px,
			height: TAG_HEIGHT * px,
			isFilled: true,
		})
	}

	override getCursor(): TLCursorType {
		return 'pointer'
	}

	// Logs what this tab would hand the worker for get_cluster_info, before the worker words it.
	override onPointerDown({ props }: TLMcpClusterOverlay) {
		// eslint-disable-next-line no-console
		console.log(props.id, readCurrentPage(this.editor, [props.id]))
	}

	override render(ctx: CanvasRenderingContext2D, overlays: TLMcpClusterOverlay[]): void {
		const hoveredId = this.editor.overlays.getHoveredOverlayId()
		ctx.textBaseline = 'middle'

		for (const { id, props } of overlays) {
			const px = 1 / props.zoom
			// Cluster ids are a hash of their members, so the colour changes whenever the membership does.
			const hue = parseInt(props.id.slice('cluster:'.length), 36) % 360
			const x = props.bounds.x - PADDING * px
			const y = props.bounds.y - PADDING * px
			const w = props.bounds.w + PADDING * 2 * px
			const h = props.bounds.h + PADDING * 2 * px

			ctx.fillStyle = `hsla(${hue}, 80%, 50%, 0.08)`
			ctx.fillRect(x, y, w, h)
			ctx.lineWidth = 1.5 * px
			ctx.strokeStyle = `hsl(${hue}, 80%, 45%)`
			ctx.strokeRect(x, y, w, h)

			const count = `${props.numberOfShapes} ${props.numberOfShapes === 1 ? 'shape' : 'shapes'}`
			const text = [props.label, count, props.id].filter(Boolean).join(' · ')
			const tagY = y - TAG_HEIGHT * px
			const textY = tagY + (TAG_HEIGHT / 2) * px
			const textX = x + BUTTON_WIDTH * px

			ctx.font = `${FONT_SIZE * px}px sans-serif`
			ctx.textAlign = 'left'
			ctx.fillStyle = `hsl(${hue}, 80%, 40%)`
			ctx.fillRect(textX, tagY, ctx.measureText(text).width + TAG_PADDING * 2 * px, TAG_HEIGHT * px)
			ctx.fillStyle = 'white'
			ctx.fillText(text, textX + TAG_PADDING * px, textY)

			ctx.font = `600 ${FONT_SIZE * px}px sans-serif`
			ctx.textAlign = 'center'
			ctx.fillStyle = `hsl(${hue}, 80%, ${id === hoveredId ? 20 : 28}%)`
			ctx.fillRect(x, tagY, BUTTON_WIDTH * px, TAG_HEIGHT * px)
			ctx.fillStyle = 'white'
			ctx.fillText(BUTTON_LABEL, x + (BUTTON_WIDTH / 2) * px, textY)
		}
	}
}
