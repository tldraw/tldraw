import {
	atom,
	DefaultColorStyle,
	Editor,
	GeoShapeGeoStyle,
	TLComponents,
	TLCreateShapePartial,
	Tldraw,
	TldrawUiButton,
	TLOnBeforeCommit,
	TLShape,
	useValue,
} from 'tldraw'
import 'tldraw/tldraw.css'
import { RejectionToasts } from '../../../permissions-fixtures/demo'
import '../../../permissions-fixtures/permissions.css'

const RULES = {
	'no-new-shapes': 'No new shapes',
	'rectangles-and-ellipses': 'Only rectangles and ellipses',
	'red-rectangles-blue-ellipses': 'Only red rectangles and blue ellipses',
} as const

type Rule = keyof typeof RULES

const currentRule = atom<Rule>('rule', 'rectangles-and-ellipses')

// [1]
function isAllowed(rule: Rule, type: string, geo?: string, color?: string) {
	switch (rule) {
		case 'no-new-shapes':
			return false
		case 'rectangles-and-ellipses':
			return type === 'geo' && (geo === 'rectangle' || geo === 'ellipse')
		case 'red-rectangles-blue-ellipses':
			return (
				type === 'geo' &&
				((geo === 'rectangle' && color === 'red') || (geo === 'ellipse' && color === 'blue'))
			)
	}
}

function isShapeAllowed(shape: TLShape) {
	const props = shape.props as { geo?: string; color?: string }
	return isAllowed(currentRule.get(), shape.type, props.geo, props.color)
}

function reasonFor(rule: Rule) {
	return rule === 'no-new-shapes' ? 'You cannot add shapes' : RULES[rule]
}

// [2]
const onBeforeCommit: TLOnBeforeCommit = ({ diff }) => {
	for (const shape of Object.values(diff.added)) {
		if (shape.typeName === 'shape' && !isShapeAllowed(shape)) {
			return { reason: reasonFor(currentRule.get()) }
		}
	}
	for (const [from, to] of Object.values(diff.updated)) {
		if (to.typeName !== 'shape' || from.typeName !== 'shape') continue
		const fromProps = from.props as { geo?: string; color?: string }
		const toProps = to.props as { geo?: string; color?: string }
		const changesKind = fromProps.geo !== toProps.geo || fromProps.color !== toProps.color
		if (changesKind && !isShapeAllowed(to)) {
			return { reason: reasonFor(currentRule.get()) }
		}
	}
	return true
}

// [3]
function registerChecks(editor: Editor) {
	editor.registerPermissionHandler('create-shapes', (data) => {
		const rule = currentRule.get()
		if (rule === 'no-new-shapes') return { reason: reasonFor(rule) }
		if (!data) return true
		const allowed = data.shapes.every((shape: TLCreateShapePartial) => {
			const props = (shape.props ?? {}) as { geo?: string; color?: string }
			return isAllowed(
				rule,
				shape.type,
				props.geo ?? editor.getStyleForNextShape(GeoShapeGeoStyle),
				props.color ?? editor.getStyleForNextShape(DefaultColorStyle)
			)
		})
		return allowed || { reason: reasonFor(rule) }
	})
}

function RulePicker() {
	const rule = useValue(currentRule)
	return (
		<div className="tlui-menu permissions-panel">
			{(Object.keys(RULES) as Rule[]).map((id) => (
				<TldrawUiButton
					key={id}
					type="normal"
					isActive={rule === id}
					onClick={() => currentRule.set(id)}
				>
					{RULES[id]}
				</TldrawUiButton>
			))}
			<RejectionToasts />
		</div>
	)
}

const components: TLComponents = { TopPanel: RulePicker }

export default function ShapeTypeRulesExample() {
	return (
		<div className="tldraw__editor">
			<Tldraw
				persistenceKey="permissions-shape-type-rules"
				onBeforeCommit={onBeforeCommit}
				onMount={registerChecks}
				components={components}
			/>
		</div>
	)
}

/*
[1]
One function says which shapes the rule allows. Both checks below use it, so the toolbar and the
store always agree.

[2]
`onBeforeCommit` sees every document change of one operation: a draw, a paste, a style change. It
rejects a new shape that the rule does not allow, and a change of kind or color that breaks the
rule. A move of a shape that you drew under another rule is still allowed. When it rejects, the
editor reverts the whole operation and emits `'commit-rejected'`, which shows as a toast here.

[3]
The permission handler tells the UI before you try. The toolbar asks `create-shapes` for each tool
with the shape that the tool makes, for example `{ type: 'geo', props: { geo: 'triangle' } }`. A
tool does not know the color yet, so the handler reads the style for the next shape. Data is
optional, so the handler must also work without it.
*/
