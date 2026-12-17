import { KeyboardEvent, useRef, useState } from 'react'
import { Editor, TLShape, useEditor, useValue } from 'tldraw'
import {
	SCREEN_TYPE,
	ScreenShape,
	reloadScreen,
	screenUrl,
	toggleFrozen,
} from '../canvas/screen-shape'
import { DEVICES, Device, isPresetSize } from '../devices'
import { getScreen } from '../screens/registry'
import { DeviceGlyph } from './device-glyph'

const TYPE_NAMES: Record<string, string> = {
	arrow: 'Arrow',
	frame: 'Frame',
	geo: 'Shape',
	note: 'Sticky note',
	text: 'Text',
}

function shapeName(editor: Editor, shape: TLShape) {
	if (shape.type === SCREEN_TYPE) {
		const screenId = (shape as ScreenShape).props.screenId
		return getScreen(screenId)?.name ?? screenId
	}
	const text = editor.getShapeUtil(shape).getText(shape)?.trim()
	if (text) return text
	return TYPE_NAMES[shape.type] ?? shape.type
}

/** Shapes sized by `w` and `h` props, which the inspector can set directly. */
function hasEditableSize(shape: TLShape): shape is TLShape & { props: { w: number; h: number } } {
	const props = shape.props as { w?: unknown; h?: unknown }
	return typeof props.w === 'number' && typeof props.h === 'number'
}

/** A number input that applies its value on Enter or blur, and reverts on Escape. */
function NumberField({
	label,
	value,
	onCommit,
}: {
	label: string
	value: number
	onCommit?: (value: number) => void
}) {
	const [draft, setDraft] = useState<string | undefined>(undefined)
	const cancelled = useRef(false)

	const commit = () => {
		const next = draft
		setDraft(undefined)
		if (cancelled.current || next === undefined || next.trim() === '' || !onCommit) {
			cancelled.current = false
			return
		}
		const number = Number(next)
		if (Number.isFinite(number)) onCommit(number)
	}

	const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
		if (event.key === 'Enter') event.currentTarget.blur()
		if (event.key === 'Escape') {
			cancelled.current = true
			event.currentTarget.blur()
		}
	}

	return (
		<label className="field">
			<span className="field__label">{label}</span>
			<input
				type="number"
				value={draft ?? Math.round(value)}
				readOnly={!onCommit}
				onChange={(event) => setDraft(event.target.value)}
				onBlur={commit}
				onKeyDown={onKeyDown}
			/>
		</label>
	)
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

	const isPreset = isPresetSize(shape.props.device, shape.props.w, shape.props.h)

	return (
		<section className="panel__group">
			<div className="panel__body">
				<div className="segmented" role="group" aria-label="Device">
					{(Object.keys(DEVICES) as Device[]).map((device) => (
						<button
							key={device}
							className="segmented__option"
							aria-pressed={isPreset && shape.props.device === device}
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
	const setPosition = (key: 'x' | 'y', value: number) =>
		editor.updateShape({ id: shape.id, type: shape.type, [key]: value })
	const sized = hasEditableSize(shape) ? shape : undefined
	const setSize = (key: 'w' | 'h', value: number) =>
		editor.updateShape({ id: shape.id, type: shape.type, props: { [key]: Math.max(1, value) } })

	return (
		<section className="panel__group">
			<h3 className="panel__subheader">Position and size</h3>
			<div className="panel__body fields">
				<NumberField label="X" value={shape.x} onCommit={(v) => setPosition('x', v)} />
				<NumberField label="Y" value={shape.y} onCommit={(v) => setPosition('y', v)} />
				<NumberField
					label="W"
					value={sized?.props.w ?? bounds.w}
					onCommit={sized && ((v) => setSize('w', v))}
				/>
				<NumberField
					label="H"
					value={sized?.props.h ?? bounds.h}
					onCommit={sized && ((v) => setSize('h', v))}
				/>
			</div>
		</section>
	)
}

export function InspectorPanel() {
	const editor = useEditor()
	const shape = useValue('only selected', () => editor.getOnlySelectedShape(), [editor])
	const count = useValue('selection count', () => editor.getSelectedShapeIds().length, [editor])

	return (
		<aside className="panel panel--right">
			<h2 className="panel__header">
				{shape && <span className="panel__title">{shapeName(editor, shape)}</span>}
				{!shape && count > 1 && `${count} selected`}
				{!shape && count < 2 && 'Inspector'}
			</h2>
			{!shape && count < 2 && <p className="panel__footnote">Select a screen to inspect it.</p>}
			{shape?.type === SCREEN_TYPE && <ScreenInspector shape={shape as ScreenShape} />}
			{shape && <GeometryInspector key={shape.id} shape={shape} />}
		</aside>
	)
}
