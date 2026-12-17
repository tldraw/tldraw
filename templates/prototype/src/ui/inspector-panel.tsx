import { TLShape, useEditor, useValue } from 'tldraw'
import {
	SCREEN_TYPE,
	ScreenShape,
	reloadScreen,
	screenUrl,
	toggleFrozen,
} from '../canvas/screen-shape'
import { DEVICES, Device } from '../devices'
import { getScreen } from '../screens/registry'
import { DeviceGlyph } from './device-glyph'

function shapeName(shape: TLShape) {
	if (shape.type === SCREEN_TYPE) {
		const screenId = (shape as ScreenShape).props.screenId
		return getScreen(screenId)?.name ?? screenId
	}
	return shape.type
}

function ScreenInspector({ shape }: { shape: ScreenShape }) {
	const editor = useEditor()
	const entry = getScreen(shape.props.screenId)

	const setDevice = (device: Device) =>
		editor.updateShape<ScreenShape>({
			id: shape.id,
			type: SCREEN_TYPE,
			props: { device, w: DEVICES[device].w, h: DEVICES[device].h },
		})

	return (
		<section className="panel__group">
			<h3 className="panel__header">{entry?.name ?? shape.props.screenId}</h3>
			<div className="panel__body">
				<div className="segmented" role="group" aria-label="Device">
					{(Object.keys(DEVICES) as Device[]).map((device) => (
						<button
							key={device}
							className="segmented__option"
							aria-pressed={shape.props.device === device}
							onClick={() => setDevice(device)}
						>
							<DeviceGlyph device={device} />
							{DEVICES[device].label}
						</button>
					))}
				</div>
				{entry && (
					<p className="source" title={entry.source}>
						{entry.source}
					</p>
				)}
				<div className="actions">
					<a
						className="button"
						href={screenUrl(shape.props.screenId)}
						target="_blank"
						rel="noreferrer"
					>
						Open
					</a>
					<button className="button" onClick={() => reloadScreen(shape.id)}>
						Reload
					</button>
					<button className="button" onClick={() => editor.setEditingShape(shape.id)}>
						Interact
					</button>
					<button
						className="button"
						aria-pressed={!!shape.props.frozenAt}
						onClick={() => toggleFrozen(editor, shape)}
					>
						{shape.props.frozenAt ? 'Unfreeze' : 'Freeze'}
					</button>
				</div>
			</div>
		</section>
	)
}

function GeometryInspector({ shape }: { shape: TLShape }) {
	const editor = useEditor()
	const bounds = editor.getShapePageBounds(shape)
	if (!bounds) return null
	const set = (key: 'x' | 'y', value: number) =>
		editor.updateShape({ id: shape.id, type: shape.type, [key]: value })

	return (
		<section className="panel__group">
			<h3 className="panel__subheader">Position and size</h3>
			<div className="panel__body fields">
				<label className="field">
					<span className="field__label">X</span>
					<input
						type="number"
						value={Math.round(shape.x)}
						onChange={(e) => set('x', Number(e.target.value))}
					/>
				</label>
				<label className="field">
					<span className="field__label">Y</span>
					<input
						type="number"
						value={Math.round(shape.y)}
						onChange={(e) => set('y', Number(e.target.value))}
					/>
				</label>
				<label className="field">
					<span className="field__label">W</span>
					<input type="number" value={Math.round(bounds.w)} readOnly />
				</label>
				<label className="field">
					<span className="field__label">H</span>
					<input type="number" value={Math.round(bounds.h)} readOnly />
				</label>
			</div>
		</section>
	)
}

function LayersList() {
	const editor = useEditor()
	const shapes = useValue('layers', () => editor.getCurrentPageShapesSorted().slice().reverse(), [
		editor,
	])
	const selected = useValue('selected ids', () => new Set(editor.getSelectedShapeIds()), [editor])

	return (
		<section className="panel__group panel__group--grow">
			<h3 className="panel__subheader">Layers</h3>
			{shapes.length === 0 && <p className="panel__footnote">Nothing on this page yet.</p>}
			<ul className="layers">
				{shapes.map((shape) => (
					<li key={shape.id}>
						<button
							className="row-item"
							aria-pressed={selected.has(shape.id)}
							style={{ paddingLeft: 12 + 12 * editor.getShapeAncestors(shape).length }}
							onClick={() => editor.select(shape.id)}
							onDoubleClick={() => editor.zoomToSelection({ animation: { duration: 200 } })}
						>
							{shape.type === SCREEN_TYPE ? (
								<DeviceGlyph device={(shape as ScreenShape).props.device} />
							) : (
								<span className="device-glyph" aria-hidden />
							)}
							<span className="row-item__label">{shapeName(shape)}</span>
						</button>
					</li>
				))}
			</ul>
		</section>
	)
}

export function InspectorPanel() {
	const editor = useEditor()
	const shape = useValue('only selected', () => editor.getOnlySelectedShape(), [editor])
	const count = useValue('selection count', () => editor.getSelectedShapeIds().length, [editor])

	return (
		<aside className="panel panel--right tl-theme__light">
			{!shape && (
				<>
					<h2 className="panel__header">{count > 1 ? `${count} selected` : 'Inspector'}</h2>
					{count < 2 && <p className="panel__footnote">Select a screen to inspect it.</p>}
				</>
			)}
			{shape?.type === SCREEN_TYPE && <ScreenInspector shape={shape as ScreenShape} />}
			{shape && <GeometryInspector shape={shape} />}
			<LayersList />
		</aside>
	)
}
