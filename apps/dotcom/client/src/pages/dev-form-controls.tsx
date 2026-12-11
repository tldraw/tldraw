/* eslint-disable tldraw/jsx-no-literals, react/no-unescaped-entities */
import { ReactNode, useEffect, useRef, useState } from 'react'
import { Helmet } from 'react-helmet-async'
import {
	TldrawUiSelect,
	TldrawUiSelectContent,
	TldrawUiSelectItem,
	TldrawUiSelectTrigger,
	TldrawUiSelectValue,
} from 'tldraw'
import 'tldraw/tldraw.css'
import {
	TlaMenuControl,
	TlaMenuControlInfoTooltip,
	TlaMenuControlLabel,
	TlaMenuDetail,
	TlaMenuSelect,
	TlaMenuSwitch,
	TlaMenuTabsRoot,
	TlaMenuTabsTab,
	TlaMenuTabsTabs,
} from '../tla/components/tla-menu/tla-menu'
import '../tla/styles/tla.css'
import { Specimen, SPECIMEN_CSS } from './dev-components-kit'
import { DevComponentsNav } from './dev-components-nav'
import { IsolationProviders } from './dev-editor-harness'
import { GalleryRoot } from './dev-gallery-theme'

/**
 * Dev-only inventory of the dotcom form controls — the tla-menu settings-control
 * set (Switch / Select / Tabs / Control rows). These are the inputs of the
 * "settings panel" half of the menus story, shown here with their full props
 * and states. All render live under IsolationProviders (the dotcom message
 * catalogue + a container element + the SDK UI context), no editor needed: Select
 * needs the container for its portal, ControlInfoTooltip reads a dotcom message
 * through useTranslation, the rest need only the SDK UI context.
 *
 * Route: /dev/components/form-controls. Companion to the menus page.
 */

export function Component() {
	return (
		<GalleryRoot>
			<Helmet>
				<title>Form controls — dev</title>
			</Helmet>
			<style>{PAGE_CSS + SPECIMEN_CSS}</style>

			<IsolationProviders>
				<div className="page">
					<DevComponentsNav />
					<header className="page__header">
						<h1 className="page__title">Form controls</h1>
						<p className="page__lede">
							The settings-panel controls from <code>tla-menu</code> — Switch, Select, Tabs, and the
							labeled Control row. These live inside the share menu and settings dialogs (the
							&ldquo;panel&rdquo; half of the <a href="/dev/components/menus">menus</a> story),
							shown here with their props and states.
						</p>
					</header>

					<section className="section">
						<h2 className="section__title">TlaMenuSwitch — all states (live)</h2>
						<p className="section__note">
							Props: <code>id · checked · onChange · disabled</code>. A native <code>checkbox</code>{' '}
							with <code>role="switch"</code>, styled.
						</p>
						<div className="grid">
							<Specimen
								label="checked"
								code={`checked`}
								meta="role=switch"
								source="tla-menu.tsx:243"
							>
								<TlaMenuSwitch id="fc-on" checked onChange={() => {}} />
							</Specimen>
							<Specimen
								label="unchecked"
								code={`checked={false}`}
								meta="role=switch"
								source="tla-menu.tsx:243"
							>
								<TlaMenuSwitch id="fc-off" checked={false} onChange={() => {}} />
							</Specimen>
							<Specimen
								label="disabled"
								code={`disabled`}
								meta="non-interactive"
								source="tla-menu.tsx:243"
							>
								<TlaMenuSwitch id="fc-dis" checked disabled onChange={() => {}} />
							</Specimen>
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">TlaMenuSelect — live</h2>
						<p className="section__note">
							A generic <code>TlaMenuSelect&lt;T&gt;</code> over a Radix Select. Notable: an{' '}
							<code>actions</code> slot for a destructive option below the choices. Rendered live —
							it needs a container element for its portal, which the page&rsquo;s providers supply.
						</p>
						<div className="grid">
							<Specimen
								label="TlaMenuSelect"
								code={`label · value · options[] · onChange`}
								meta="generic <T> · Radix Select · ×4"
								source="tla-menu.tsx:119"
							>
								<TlaMenuSelect
									id="fc-select"
									label="Access"
									value="editor"
									onChange={() => {}}
									options={[
										{ value: 'editor', label: 'Can edit' },
										{ value: 'viewer', label: 'Can view' },
									]}
								/>
							</Specimen>
							<Specimen
								label="with actions"
								code={`actions={[{ label: 'Remove', onSelect }]}`}
								meta="destructive action below options"
								source="tla-menu.tsx:119"
							>
								<TlaMenuSelect
									id="fc-select-actions"
									label="Member"
									value="editor"
									onChange={() => {}}
									options={[
										{ value: 'editor', label: 'Can edit' },
										{ value: 'viewer', label: 'Can view' },
									]}
									actions={[
										{ id: 'remove', label: 'Remove member', onSelect: () => {}, destructive: true },
									]}
								/>
							</Specimen>
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">Two selects — TldrawUiSelect and TlaMenuSelect</h2>
						<p className="section__note">
							Both wrap Radix Select. <code>TldrawUiSelect</code> is the SDK&rsquo;s, built from
							parts (root, trigger, value, content, item); no SDK or tldraw.com UI renders it, only
							the ui-primitives example. <code>TlaMenuSelect</code> is tldraw.com&rsquo;s, built
							from an <code>options</code> array; the share menu and workspace settings render it.
							Below, each sits in the same labelled control row with the same options. Under each,
							the attributes that name its trigger, read from the DOM.
						</p>
						<div className="grid">
							<Specimen
								label="TldrawUiSelect"
								code={`<TldrawUiSelect id aria-label><TldrawUiSelectTrigger>…`}
								meta="SDK · compound parts"
								source="primitives/TldrawUiSelect.tsx"
							>
								<SdkSelectRow />
							</Specimen>
							<Specimen
								label="TlaMenuSelect"
								code={`<TlaMenuSelect id label={currentLabel} options />`}
								meta="tldraw.com · options array"
								source="tla-menu.tsx:121"
							>
								<DotcomSelectRow />
							</Specimen>
						</div>
						<div className="grid">
							<Specimen
								label="with icons"
								code={`<TldrawUiSelectItem icon value label />`}
								meta="SDK"
								source="primitives/TldrawUiSelect.tsx"
							>
								<SdkSizeSelect id="fc-sdk-icons" icons />
							</Specimen>
							<Specimen
								label="disabled item"
								code={`<TldrawUiSelectItem disabled />`}
								meta="SDK · large disabled"
								source="primitives/TldrawUiSelect.tsx"
							>
								<SdkSizeSelect id="fc-sdk-disabled-item" disableLarge />
							</Specimen>
							<Specimen
								label="disabled"
								code={`<TldrawUiSelect disabled>`}
								meta="SDK · non-interactive"
								source="primitives/TldrawUiSelect.tsx"
							>
								<SdkSizeSelect id="fc-sdk-disabled" disabled />
							</Specimen>
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">TlaMenuTabs — Root / Tabs / Tab / Page (live)</h2>
						<p className="section__note">
							ARIA tabs (<code>role=tablist / tab / tabpanel</code>). The share menu&rsquo;s Invite
							/ Export / Publish tabs, rendered with the real components (Invite active).
						</p>
						<div className="grid">
							<Specimen
								label="TlaMenuTabs"
								code={`<Root activeTab><Tabs><Tab id>`}
								meta="role=tablist · Invite active"
								source="tla-menu.tsx:296"
							>
								<TlaMenuTabsRoot activeTab="invite" onTabChange={() => {}}>
									<TlaMenuTabsTabs>
										<TlaMenuTabsTab id="invite">Invite</TlaMenuTabsTab>
										<TlaMenuTabsTab id="export">Export</TlaMenuTabsTab>
										<TlaMenuTabsTab id="publish">Publish</TlaMenuTabsTab>
									</TlaMenuTabsTabs>
								</TlaMenuTabsRoot>
							</Specimen>
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">
							Control rows — Control / Label / InfoTooltip / Detail
						</h2>
						<p className="section__note">
							The layout pieces that hold a control: a label, an optional info tooltip, and detail
							text.
						</p>
						<div className="grid">
							<Specimen
								label="TlaMenuControl"
								code={`<TlaMenuControl>`}
								meta="labeled row · ×10"
								source="tla-menu.tsx:43"
							>
								<TlaMenuControl className="fcWide">
									<TlaMenuControlLabel htmlFor="fc-ctrl">Share this file</TlaMenuControlLabel>
									<TlaMenuSwitch id="fc-ctrl" checked onChange={() => {}} />
								</TlaMenuControl>
							</Specimen>
							<Specimen
								label="TlaMenuControlLabel"
								code={`<TlaMenuControlLabel>`}
								meta="control label · ×10"
								source="tla-menu.tsx:96"
							>
								<TlaMenuControlLabel htmlFor="fc-lbl">Label text</TlaMenuControlLabel>
							</Specimen>
							<Specimen
								label="TlaMenuControlInfoTooltip"
								code={`<TlaMenuControlInfoTooltip>`}
								meta="info icon · tooltip on hover"
								source="tla-menu.tsx:60"
							>
								<TlaMenuControlInfoTooltip>
									More information about this setting
								</TlaMenuControlInfoTooltip>
							</Specimen>
							<Specimen
								label="TlaMenuDetail"
								code={`<TlaMenuDetail>`}
								meta="detail text · ×1"
								source="tla-menu.tsx:111"
							>
								<TlaMenuDetail>Supporting detail copy</TlaMenuDetail>
							</Specimen>
						</div>
					</section>
				</div>
			</IsolationProviders>
		</GalleryRoot>
	)
}

const ACCESS_LABELS = { editor: 'Can edit', viewer: 'Can view' } as const
type Access = keyof typeof ACCESS_LABELS

function SdkSelectRow() {
	const [value, setValue] = useState<Access>('editor')
	return (
		<NameReadout>
			<TlaMenuControl className="fcWide">
				<TlaMenuControlLabel htmlFor="fc-sdk-access">Link access</TlaMenuControlLabel>
				<TldrawUiSelect
					id="fc-sdk-access"
					aria-label="Link access"
					value={value}
					onValueChange={(next) => setValue(next as Access)}
				>
					<TldrawUiSelectTrigger>
						<TldrawUiSelectValue>{ACCESS_LABELS[value]}</TldrawUiSelectValue>
					</TldrawUiSelectTrigger>
					<TldrawUiSelectContent align="end">
						<TldrawUiSelectItem value="editor" label={ACCESS_LABELS.editor} />
						<TldrawUiSelectItem value="viewer" label={ACCESS_LABELS.viewer} />
					</TldrawUiSelectContent>
				</TldrawUiSelect>
			</TlaMenuControl>
		</NameReadout>
	)
}

function DotcomSelectRow() {
	const [value, setValue] = useState<Access>('editor')
	return (
		<NameReadout>
			<TlaMenuControl className="fcWide">
				<TlaMenuControlLabel htmlFor="fc-tla-access">Link access</TlaMenuControlLabel>
				<TlaMenuSelect<Access>
					id="fc-tla-access"
					label={ACCESS_LABELS[value]}
					value={value}
					onChange={setValue}
					options={[
						{ value: 'editor', label: ACCESS_LABELS.editor },
						{ value: 'viewer', label: ACCESS_LABELS.viewer },
					]}
				/>
			</TlaMenuControl>
		</NameReadout>
	)
}

function SdkSizeSelect({
	id,
	icons,
	disableLarge,
	disabled,
}: {
	id: string
	icons?: boolean
	disableLarge?: boolean
	disabled?: boolean
}) {
	const [value, setValue] = useState('medium')
	return (
		<TldrawUiSelect id={id} value={value} onValueChange={setValue} disabled={disabled}>
			<TldrawUiSelectTrigger>
				<TldrawUiSelectValue icon={icons ? `size-${value}` : undefined}>
					{value}
				</TldrawUiSelectValue>
			</TldrawUiSelectTrigger>
			<TldrawUiSelectContent>
				<TldrawUiSelectItem value="small" label="Small" icon={icons ? 'size-small' : undefined} />
				<TldrawUiSelectItem
					value="medium"
					label="Medium"
					icon={icons ? 'size-medium' : undefined}
				/>
				<TldrawUiSelectItem
					value="large"
					label="Large"
					icon={icons ? 'size-large' : undefined}
					disabled={disableLarge}
				/>
			</TldrawUiSelectContent>
		</TldrawUiSelect>
	)
}

/** The attributes that name a select's trigger, and any aria-label on a wrapper, as rendered. */
function NameReadout({ children }: { children: ReactNode }) {
	const ref = useRef<HTMLDivElement>(null)
	const [lines, setLines] = useState<string[]>([])
	useEffect(() => {
		const root = ref.current
		if (!root) return
		const read = () => {
			const trigger = root.querySelector('[role="combobox"]')
			if (!trigger) return
			const forLabel = trigger.id
				? root.querySelector(`label[for="${CSS.escape(trigger.id)}"]`)
				: null
			const labelTargets = Array.from(root.querySelectorAll('label[for]')).map((label) => {
				const target = document.getElementById(label.getAttribute('for') ?? '')
				return `<label for="${label.getAttribute('for')}"> points at ${target ? `<${target.tagName.toLowerCase()}${target.getAttribute('role') ? ` role="${target.getAttribute('role')}"` : ''}>` : 'nothing'}`
			})
			const wrappers = Array.from(root.querySelectorAll('[aria-label]'))
				.filter((element) => element !== trigger && element.contains(trigger))
				.map(
					(element) =>
						`aria-label="${element.getAttribute('aria-label')}" also on <${element.tagName.toLowerCase()}> (role: ${element.getAttribute('role') ?? 'none'})`
				)
			setLines([
				`trigger: <${trigger.tagName.toLowerCase()} role="combobox"> id=${trigger.id ? `"${trigger.id}"` : '(none)'}`,
				`trigger aria-label: ${trigger.hasAttribute('aria-label') ? `"${trigger.getAttribute('aria-label')}"` : '(none)'}`,
				`<label> for the trigger: ${forLabel ? `"${forLabel.textContent}"` : '(none)'}`,
				`trigger text: "${trigger.textContent}"`,
				...labelTargets,
				...wrappers,
			])
		}
		read()
		const observer = new MutationObserver(read)
		observer.observe(root, {
			attributes: true,
			characterData: true,
			childList: true,
			subtree: true,
		})
		return () => observer.disconnect()
	}, [])
	return (
		<div ref={ref} className="nameReadout">
			{children}
			<pre className="nameReadout__lines">{lines.join('\n')}</pre>
		</div>
	)
}

const PAGE_CSS = `
.page {
	min-height: 100vh;
	background: var(--tl-color-background);
	color: var(--tl-color-text);
	font-family: var(--tla-font-ui);
	padding: 24px 40px 80px;
	box-sizing: border-box;
}
.page__header { max-width: 760px; margin-bottom: 40px; }
.page__title { font-size: 28px; font-weight: 700; margin: 0 0 12px; }
.page__lede { font-size: 14px; line-height: 1.6; color: var(--tl-color-text-1); margin: 0; }
.page__lede code, .section__note code, .page__footer code { font-family: ui-monospace, monospace; font-size: 0.92em; background: var(--tl-color-low); padding: 1px 4px; border-radius: 3px; }
.page__lede a, .page__footer a { color: var(--tl-color-primary); }
.section { margin-bottom: 48px; }
.section__title { font-size: 18px; font-weight: 600; margin: 0 0 6px; }
.section__note { font-size: 13px; line-height: 1.6; color: var(--tl-color-text-1); margin: 0 0 16px; max-width: 760px; }
.fcWide { width: 100%; }
.grid + .grid { margin-top: 16px; }
.nameReadout { display: flex; flex-direction: column; gap: 12px; width: 100%; }
.nameReadout__lines { margin: 0; font-family: ui-monospace, monospace; font-size: 11px; line-height: 1.6; color: var(--tl-color-text-1); white-space: pre-wrap; overflow-wrap: anywhere; }
.ctrlMock { display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px; border: 1px solid var(--tla-color-secondary-border, var(--tl-color-divider)); border-radius: var(--tl-radius-2); background: var(--tl-color-panel); font-size: 12px; }
.tabMock { display: inline-flex; gap: 4px; }
.tabMock span { padding: 4px 10px; border-radius: var(--tl-radius-2); font-size: 12px; color: var(--tl-color-text-3); }
.tabMock span[data-active] { background: var(--tl-color-muted-2); color: var(--tl-color-text); }
.rowMock { padding: 6px 10px; border-radius: var(--tl-radius-2); font-size: 13px; background: var(--tl-color-panel); border: 1px solid var(--tl-color-divider); min-width: 130px; text-align: left; }
.rowMock--wide { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; box-sizing: border-box; }
.page__footer { max-width: 760px; font-size: 13px; line-height: 1.7; color: var(--tl-color-text-1); border-top: 1px solid var(--tl-color-divider); padding-top: 20px; }
`
