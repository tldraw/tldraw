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

	return (
		<section className="panel__section">
			<h3>{entry?.name ?? shape.props.screenId}</h3>
			<label className="field">
				Device
				<select
					value={shape.props.device}
					onChange={(event) => {
						const device = event.target.value as Device
						editor.updateShape<ScreenShape>({
							id: shape.id,
							type: SCREEN_TYPE,
							props: { device, w: DEVICES[device].w, h: DEVICES[device].h },
						})
					}}
				>
					{Object.entries(DEVICES).map(([id, device]) => (
						<option key={id} value={id}>
							{device.label} ({device.w}×{device.h})
						</option>
					))}
				</select>
			</label>
			{entry && <p className="muted mono">{entry.source}</p>}
			<div className="row">
				<a
					className="panel-button"
					href={screenUrl(shape.props.screenId)}
					target="_blank"
					rel="noreferrer"
				>
					Open
				</a>
				<button className="panel-button" onClick={() => reloadScreen(shape.id)}>
					Reload
				</button>
				<button className="panel-button" onClick={() => editor.setEditingShape(shape.id)}>
					Interact
				</button>
				<button className="panel-button" onClick={() => toggleFrozen(editor, shape)}>
					{shape.props.frozenAt ? 'Unfreeze' : 'Freeze'}
				</button>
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
		<section className="panel__section">
			<h3>{shapeName(shape)}</h3>
			<div className="grid2">
				<label className="field">
					X
					<input
						type="number"
						value={Math.round(shape.x)}
						onChange={(e) => set('x', Number(e.target.value))}
					/>
				</label>
				<label className="field">
					Y
					<input
						type="number"
						value={Math.round(shape.y)}
						onChange={(e) => set('y', Number(e.target.value))}
					/>
				</label>
				<label className="field">
					W
					<input type="number" value={Math.round(bounds.w)} readOnly />
				</label>
				<label className="field">
					H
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
		<section className="panel__section">
			<h3>Layers</h3>
			{shapes.length === 0 && <p className="muted">Nothing on this page yet.</p>}
			<ul className="layers">
				{shapes.map((shape) => (
					<li key={shape.id}>
						<button
							className={selected.has(shape.id) ? 'layer layer--selected' : 'layer'}
							style={{ paddingLeft: 8 + 12 * editor.getShapeAncestors(shape).length }}
							onClick={() => editor.select(shape.id)}
							onDoubleClick={() => editor.zoomToSelection({ animation: { duration: 200 } })}
						>
							{shapeName(shape)}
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
		<aside className="panel panel--right">
			<h2 className="panel__title">Inspector</h2>
			{!shape && (
				<p className="muted panel__hint">
					{count > 1 ? `${count} shapes selected` : 'Select a screen to inspect it.'}
				</p>
			)}
			{shape?.type === SCREEN_TYPE && <ScreenInspector shape={shape as ScreenShape} />}
			{shape && <GeometryInspector shape={shape} />}
			<LayersList />
		</aside>
	)
}
