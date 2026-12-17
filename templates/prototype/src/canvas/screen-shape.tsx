import {
	createShapeId,
	BaseBoxShapeUtil,
	Computed,
	Editor,
	HTMLContainer,
	RecordProps,
	Atom,
	T,
	TLShape,
	atom,
	TLShapeId,
	computed,
	react,
	useEditor,
	useIsEditing,
	useValue,
} from 'tldraw'
import { DEVICES, Device, screenSizeLabel } from '../devices'
import { getScreen } from '../screens/registry'

export const SCREEN_TYPE = 'screen'

declare module 'tldraw' {
	export interface TLGlobalShapePropsMap {
		[SCREEN_TYPE]: {
			w: number
			h: number
			screenId: string
			device: Device
			/** When set, the screen shows a static card instead of the live app. */
			frozenAt: number | null
		}
	}
}

export type ScreenShape = TLShape<typeof SCREEN_TYPE>

/** Where screens are served from. Set VITE_SCREEN_ORIGIN to run them on a separate origin. */
const SCREEN_ORIGIN = (import.meta.env.VITE_SCREEN_ORIGIN as string | undefined) ?? ''

export function screenUrl(screenId: string) {
	return `${SCREEN_ORIGIN}/screen.html?id=${encodeURIComponent(screenId)}`
}

/** Below this zoom, screens are hidden: the text would be unreadable anyway. */
const MIN_VISIBLE_ZOOM = 0.2
/** At most this many screens keep a mounted iframe. */
const MAX_MOUNTED_SCREENS = 30

/** Bumping a screen's count remounts its iframe, which reloads it. */
const reloadCounts = atom<Record<string, number>>('screen reloads', {})

export function reloadScreen(id: TLShapeId) {
	reloadCounts.update((counts) => ({ ...counts, [id]: (counts[id] ?? 0) + 1 }))
}

interface ScreenLifecycle {
	visible: Computed<Set<TLShapeId>>
	mounted: Atom<Set<TLShapeId>>
}

const lifecycles = new WeakMap<Editor, ScreenLifecycle>()

/**
 * Which screens are on screen, and which keep a mounted iframe. A screen's iframe mounts the first
 * time it becomes visible and then stays mounted, hidden when off screen, so the running app keeps
 * its state and never reloads. Iframes are only unmounted when more than `MAX_MOUNTED_SCREENS` are
 * mounted, least recently visible first.
 */
function getScreenLifecycle(editor: Editor): ScreenLifecycle {
	let lifecycle = lifecycles.get(editor)
	if (lifecycle) return lifecycle

	const visible = computed('visible screens', () => {
		const ids = new Set<TLShapeId>()
		const editingId = editor.getEditingShapeId()
		if (editingId) ids.add(editingId)
		if (editor.getZoomLevel() < MIN_VISIBLE_ZOOM) return ids
		const culled = editor.getCulledShapes()
		for (const shape of editor.getCurrentPageShapes()) {
			if (shape.type === SCREEN_TYPE && !culled.has(shape.id)) ids.add(shape.id)
		}
		return ids
	})
	const mounted = atom<Set<TLShapeId>>('mounted screens', new Set())
	const lastVisibleAt = new Map<TLShapeId, number>()

	react('mount visible screens', () => {
		const now = Date.now()
		const next = new Set(mounted.__unsafe__getWithoutCapture())
		for (const id of visible.get()) {
			lastVisibleAt.set(id, now)
			next.add(id)
		}
		for (const id of next) {
			if (!editor.getShape(id)) {
				next.delete(id)
				lastVisibleAt.delete(id)
			}
		}
		const evictable = [...next]
			.filter((id) => !visible.get().has(id))
			.sort((a, b) => (lastVisibleAt.get(a) ?? 0) - (lastVisibleAt.get(b) ?? 0))
		while (next.size > MAX_MOUNTED_SCREENS && evictable.length) {
			next.delete(evictable.shift()!)
		}
		mounted.set(next)
	})

	lifecycle = { visible, mounted }
	lifecycles.set(editor, lifecycle)
	return lifecycle
}

export function toggleFrozen(editor: Editor, shape: ScreenShape) {
	editor.updateShape<ScreenShape>({
		id: shape.id,
		type: SCREEN_TYPE,
		props: { frozenAt: shape.props.frozenAt ? null : Date.now() },
	})
}

function ScreenFrame({ shape }: { shape: ScreenShape }) {
	const editor = useEditor()
	const isEditing = useIsEditing(shape.id)
	const isVisible = useValue(
		'is visible',
		() => getScreenLifecycle(editor).visible.get().has(shape.id),
		[editor, shape.id]
	)
	const isMounted = useValue(
		'is mounted',
		() => getScreenLifecycle(editor).mounted.get().has(shape.id),
		[editor, shape.id]
	)
	const reloads = useValue('reloads', () => reloadCounts.get()[shape.id] ?? 0, [shape.id])
	const entry = getScreen(shape.props.screenId)
	const name = entry?.name ?? shape.props.screenId
	const { frozenAt, device, w, h } = shape.props

	return (
		<HTMLContainer className="screen-shape">
			<div className="screen-shape__label">
				{name} · {screenSizeLabel(device, w, h)}
				{frozenAt && <span> · frozen {new Date(frozenAt).toLocaleString()}</span>}
				{isEditing && !frozenAt && (
					<span className="screen-shape__hint"> · interacting (Esc to stop)</span>
				)}
			</div>
			{isMounted && !frozenAt && (
				<iframe
					key={reloads}
					className="screen-shape__frame"
					src={screenUrl(shape.props.screenId)}
					title={name}
					style={{
						pointerEvents: isEditing ? 'all' : 'none',
						visibility: isVisible ? 'visible' : 'hidden',
					}}
					onPointerDown={(event) => isEditing && event.stopPropagation()}
				/>
			)}
			{(frozenAt || !isMounted || !isVisible) && (
				<div className="screen-shape__placeholder">
					<strong>{name}</strong>
					<span>
						{frozenAt ? `Frozen ${new Date(frozenAt).toLocaleString()}` : 'Zoom in to load'}
					</span>
				</div>
			)}
		</HTMLContainer>
	)
}

export class ScreenShapeUtil extends BaseBoxShapeUtil<ScreenShape> {
	static override type = SCREEN_TYPE
	static override props: RecordProps<ScreenShape> = {
		w: T.number,
		h: T.number,
		screenId: T.string,
		device: T.literalEnum('desktop', 'tablet', 'mobile'),
		frozenAt: T.number.nullable(),
	}

	getDefaultProps(): ScreenShape['props'] {
		return {
			w: DEVICES.desktop.w,
			h: DEVICES.desktop.h,
			screenId: 'dashboard',
			device: 'desktop',
			frozenAt: null,
		}
	}

	override canEdit() {
		return true
	}

	override isAspectRatioLocked() {
		return false
	}

	component(shape: ScreenShape) {
		return <ScreenFrame shape={shape} />
	}

	getIndicatorPath(shape: ScreenShape) {
		const path = new Path2D()
		path.rect(0, 0, shape.props.w, shape.props.h)
		return path
	}
}

export function createScreen(
	editor: Editor,
	screenId: string,
	center: { x: number; y: number },
	device: Device = getScreen(screenId)?.device ?? 'desktop'
) {
	const { w, h } = DEVICES[device]
	const id = createShapeId()
	editor.createShape<ScreenShape>({
		id,
		type: SCREEN_TYPE,
		x: center.x - w / 2,
		y: center.y - h / 2,
		props: { w, h, screenId, device, frozenAt: null },
	})
	return id
}
