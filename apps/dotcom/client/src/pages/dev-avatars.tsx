/* eslint-disable tldraw/jsx-no-literals */
import {
	Avatar,
	CommentPin,
	CommentsList,
	CountBadge,
	Mention,
	MentionList,
	Reactions,
	type MentionMember,
} from '@tldraw/commenting'
import classNames from 'classnames'
import { Helmet } from 'react-helmet-async'
import { TldrawUiButton } from 'tldraw'
import 'tldraw/tldraw.css'
import { AgentAvatar } from '../tla/components/TlaEditor/TlaCommentByline'
import { TlaIcon } from '../tla/components/TlaIcon/TlaIcon'
import { TlaSidebarMcpLink } from '../tla/components/TlaSidebar/components/TlaSidebarMcpLink'
import { ADA, GRACE, LIST_ITEMS, noop, REACTIONS } from './dev-comment-fixtures'
import { Specimen, SPECIMEN_CSS } from './dev-components-kit'
import { DevComponentsNav } from './dev-components-nav'
import { IsolationProviders } from './dev-editor-harness'
import '../tla/styles/tla.css'
import dialogStyles from '../tla/components/dialogs/dialogs.module.css'
import notificationStyles from '../tla/components/TlaSidebar/components/notifications.module.css'
import sidebarStyles from '../tla/components/TlaSidebar/sidebar.module.css'

/**
 * Dev-only inventory of avatars, badges and dots: the small round marks that stand for a person,
 * a count or a state, across the SDK, commenting, mentions and dotcom. The commenting avatar
 * renders live inside each component that resizes it; marks whose components need an editor or
 * app state are drawn with their real classes, marked mock.
 *
 * Route: /dev/components/avatars.
 */

const MEMBERS: MentionMember[] = [{ ...ADA, id: 'ada' }]

export function Component() {
	return (
		<div
			className="tla tl-container tla-theme-container tla-theme__light tl-theme__light"
			style={{ position: 'absolute', inset: 0, display: 'block', overflow: 'auto' }}
		>
			<Helmet>
				<title>Avatars and badges inventory — dev</title>
			</Helmet>
			<style>{SPECIMEN_CSS + PAGE_CSS}</style>

			<IsolationProviders>
				<div className="page">
					<DevComponentsNav />
					<header className="page__header">
						<h1 className="page__title">Avatars and badges</h1>
						<p className="page__lede">
							Small round marks that stand for a person, a count or a state. The commenting{' '}
							<code>Avatar</code> is one component that its parents resize; the SDK and dotcom each
							draw their own person mark, and the unread and new dots are three separate rules.
						</p>
					</header>

					<section className="section">
						<div className="stats">
							<Stat n={String(AVATARS.length)} label="avatar sizes" accent />
							<Stat n={String(DOTS.length)} label="dots and badges" />
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">One Avatar, resized by its parent (live)</h2>
						<p className="section__note">
							<code>Avatar</code> sets 28px. Each component it sits in overrides that with a
							descendant selector, down to a 12px dot with its initial hidden.
						</p>
						<div className="grid">
							<Specimen
								label="Avatar"
								code={`<Avatar author />`}
								meta="28px · 11px initial · the default"
								source="@tldraw/mentions avatar.tsx · mentions.css:3"
							>
								<div className="row">
									<Avatar author={ADA} />
									<Avatar author={GRACE} />
								</div>
							</Specimen>
							<Specimen
								label="in CommentPin"
								code={`<CommentPin><Avatar /></CommentPin>`}
								meta="22px inside the 28px pin"
								source="comments.css:387"
							>
								<div className="row">
									<CommentPin>
										<Avatar author={ADA} />
									</CommentPin>
									<CommentPin open>
										<Avatar author={GRACE} />
									</CommentPin>
								</div>
							</Specimen>
							<Specimen
								label="in MentionList"
								code={`<MentionList members />`}
								meta="20px · 10px initial"
								source="mentions.css:52"
							>
								<div className="stage260">
									<MentionList members={MEMBERS} activeIndex={0} onSelect={noop} />
								</div>
							</Specimen>
							<Specimen
								label="in CommentsList"
								code={`<CommentsList items />`}
								meta="12px dot · initial hidden · also threads, previews and stacks"
								source="comments.css:688"
							>
								<div className="stage260">
									<CommentsList items={LIST_ITEMS.slice(0, 1)} onSelect={noop} />
								</div>
							</Specimen>
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">Other person marks</h2>
						<div className="grid">
							<Specimen
								label=".tlui-people-menu__avatar"
								code={`<div className="tlui-people-menu__avatar">`}
								meta="SDK · 24px · 2px background ring · mock: the people menu reads editor presence; live on the presence page"
								source="tldraw SharePanel · ui.css:2048"
								mock
							>
								<div className="row">
									<div
										className="tlui-people-menu__avatar"
										style={{ backgroundColor: ADA.color, color: 'white' }}
									>
										A
									</div>
									<div
										className="tlui-people-menu__avatar"
										style={{ backgroundColor: GRACE.color, color: 'white' }}
									>
										G
									</div>
								</div>
							</Specimen>
							<Specimen
								label=".memberAvatar"
								code={`<div className={styles.memberAvatar} style={{ backgroundColor }}>`}
								meta="dotcom · 24px · bold initial · #ff6b35 when a member has no colour · mock: inline markup in the member list, not a component"
								source="dialogs/WorkspaceSettingsDialog.tsx:459 · dialogs.module.css:265"
								mock
							>
								<div className="row">
									<div className={dialogStyles.memberAvatar} style={{ backgroundColor: ADA.color }}>
										A
									</div>
									<div className={dialogStyles.memberAvatar} style={{ backgroundColor: '#ff6b35' }}>
										G
									</div>
								</div>
							</Specimen>
							<Specimen
								label="AgentAvatar"
								code={`<AgentAvatar client ownerAvatar />`}
								meta="dotcom · the owner's avatar with a 9px agent badge · default and in a list"
								source="TlaEditor/TlaCommentByline.tsx · comment-byline.module.css"
							>
								<div className="row">
									<AgentAvatar client="claude" ownerAvatar={<Avatar author={ADA} />} />
									<div className="tlui-cmt-list">
										<AgentAvatar client="claude" ownerAvatar={<Avatar author={ADA} />} />
									</div>
								</div>
							</Specimen>
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">Counts and pills</h2>
						<div className="grid">
							<Specimen
								label="CountBadge"
								code={`<CountBadge count open? />`}
								meta="commenting · the marker size · cluster and stack markers"
								source="@tldraw/commenting ui/count-badge.tsx · comments.css:404"
							>
								<div className="row">
									<CountBadge count={3} />
									<CountBadge count={12} open />
								</div>
							</Specimen>
							<Specimen
								label="CommentPin, resolved"
								code={`<CommentPin resolved />`}
								meta="commenting · the marker size · 50% 50% 50% 0 corners"
								source="@tldraw/commenting ui/comment-pin.tsx · comments.css:374"
							>
								<CommentPin resolved />
							</Specimen>
							<Specimen
								label="Reactions"
								code={`<Reactions reactions canReact />`}
								meta="commenting · --tl-radius-1 pills"
								source="@tldraw/commenting · comments.css:427"
							>
								<Reactions reactions={REACTIONS} canReact onToggle={noop} />
							</Specimen>
							<Specimen
								label="Mention"
								code={`<Mention name />`}
								meta="mentions · 12% selected tint · 4px literal radius"
								source="@tldraw/mentions mention.tsx · mentions.css:23"
							>
								<span className="text">
									Over to <Mention name="Grace Hopper" /> for review.
								</span>
							</Specimen>
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">Dots</h2>
						<p className="section__note">
							Three &ldquo;something new&rdquo; dots, all in <code>--tl-color-selected</code>, at
							two sizes and from three stylesheets.
						</p>
						<div className="grid">
							<Specimen
								label=".badge (bell)"
								code={`<TlaSidebarNotificationsButton />`}
								meta="dotcom · 7px · 2px sidebar-colour ring · unread notifications · mock: the badge shows while useCommentNotifications, which reads the app through useMaybeApp, has unread rows"
								source="TlaSidebarNotificationsButton.tsx · notifications.module.css:94"
								mock
							>
								<div className="bellStage">
									<TldrawUiButton
										type="icon"
										className={classNames(
											sidebarStyles.sidebarCreateFileButton,
											notificationStyles.button
										)}
									>
										<TlaIcon icon="notification" />
										<span className={notificationStyles.badge} />
									</TldrawUiButton>
								</div>
							</Specimen>
							<Specimen
								label=".unreadDot"
								code={`<span className={styles.unreadDot} />`}
								meta="dotcom · 7px · an unread row in the notifications panel · mock: TlaSidebarNotificationsPanel builds its rows from the app's notifications"
								source="notifications.module.css:68"
								mock
							>
								<span className={notificationStyles.unreadDot} style={{ marginTop: 0 }} />
							</Specimen>
							<Specimen
								label=".sidebarLinkButtonNewDot"
								code={`<TlaSidebarMcpLink />`}
								meta="dotcom · 6px · a sidebar link that is new to you · shows until the link is clicked, stored in localStorage under tldraw-dotcom:sidebar-mcp-link:seen"
								source="TlaSidebar/components/TlaSidebarMcpLink.tsx · sidebar.module.css:352"
							>
								<div className="sidebarStage">
									<TlaSidebarMcpLink />
								</div>
							</Specimen>
							<Specimen
								label="GuestBadge"
								code={`<div className={styles.sidebarFileListItemGuestBadgeTrigger}><TlaIcon icon="group" />`}
								meta="dotcom · a file shared with you · round icon trigger · mock: GuestBadge isn't exported from TlaSidebarFileLink.tsx"
								source="TlaSidebar/components/TlaSidebarFileLink.tsx:341 · sidebar.module.css:1001"
								mock
							>
								<div className={sidebarStyles.sidebarFileListItemGuestBadge}>
									<div className={sidebarStyles.sidebarFileListItemGuestBadgeTrigger}>
										<TlaIcon icon="group" className="tlui-guest-icon" />
									</div>
								</div>
							</Specimen>
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">Every person mark</h2>
						<table className="matrix">
							<thead>
								<tr>
									<th>mark</th>
									<th>family</th>
									<th>size</th>
									<th>initial</th>
									<th>source</th>
								</tr>
							</thead>
							<tbody>
								{AVATARS.map((a) => (
									<tr key={a.name}>
										<td>{a.name}</td>
										<td>{a.family}</td>
										<td>{a.size}</td>
										<td>{a.initial}</td>
										<td>{a.source}</td>
									</tr>
								))}
							</tbody>
						</table>
					</section>

					<section className="section">
						<h2 className="section__title">Every dot and badge</h2>
						<table className="matrix">
							<thead>
								<tr>
									<th>mark</th>
									<th>family</th>
									<th>size</th>
									<th>colour</th>
									<th>ring</th>
									<th>source</th>
								</tr>
							</thead>
							<tbody>
								{DOTS.map((d) => (
									<tr key={d.name}>
										<td>{d.name}</td>
										<td>{d.family}</td>
										<td>{d.size}</td>
										<td>{d.colour}</td>
										<td>{d.ring}</td>
										<td>{d.source}</td>
									</tr>
								))}
							</tbody>
						</table>
					</section>

					<section className="section">
						<h2 className="section__title">Marker tokens</h2>
						<p className="section__note">
							Commenting&rsquo;s pins and count badges are sized and lifted by their own tokens, set
							on <code>.tl-container</code>. The marker shadow&rsquo;s comment says it leaves out{' '}
							<code>--tl-shadow-3</code>&rsquo;s inset ring; its value includes it.
						</p>
						<table className="matrix">
							<thead>
								<tr>
									<th>token</th>
									<th>value</th>
									<th>source</th>
								</tr>
							</thead>
							<tbody>
								{MARKER_TOKENS.map(([token, value, source]) => (
									<tr key={token}>
										<td>{token}</td>
										<td>{value}</td>
										<td>{source}</td>
									</tr>
								))}
							</tbody>
						</table>
					</section>
				</div>
			</IsolationProviders>
		</div>
	)
}

const Stat = ({ n, label, accent }: { n: string; label: string; accent?: boolean }) => (
	<div className="stat" data-accent={accent || undefined}>
		<div className="stat__n">{n}</div>
		<div className="stat__label">{label}</div>
	</div>
)

const AVATARS: ReadonlyArray<{
	name: string
	family: string
	size: string
	initial: string
	source: string
}> = [
	{
		name: 'Avatar',
		family: 'mentions',
		size: '28px',
		initial: '11px · 600',
		source: 'mentions.css:3',
	},
	{
		name: 'Avatar in a pin',
		family: 'commenting',
		size: '22px',
		initial: '11px',
		source: 'comments.css:387',
	},
	{
		name: 'Avatar in MentionList',
		family: 'mentions',
		size: '20px',
		initial: '10px',
		source: 'mentions.css:52',
	},
	{
		name: 'Avatar in a list, thread, preview or stack',
		family: 'commenting',
		size: '12px',
		initial: 'hidden (font-size 0)',
		source: 'comments.css:688',
	},
	{
		name: 'Avatar in a thread composer',
		family: 'commenting',
		size: 'not shown',
		initial: '—',
		source: 'comments.css:701',
	},
	{
		name: 'people menu avatar',
		family: 'SDK',
		size: '24px + 2px ring',
		initial: '10px · 700',
		source: 'tldraw ui.css:2048',
	},
	{
		name: '.memberAvatar',
		family: 'dotcom',
		size: '24px',
		initial: '12px · bold',
		source: 'dialogs.module.css:265',
	},
]

const MARKER_TOKENS: ReadonlyArray<readonly [string, string, string]> = [
	['--tlui-cmt-pin-size', '28px', 'comments.css:542'],
	['--tlui-cmt-marker-size', 'var(--tlui-cmt-pin-size)', 'comments.css:547'],
	[
		'--tlui-cmt-marker-shadow',
		'0 1px 2px hsl(0 0% 0% / 28%), 0 2px 6px hsl(0 0% 0% / 14%), inset 0 0 0 1px panel-contrast',
		'comments.css:551',
	],
	[
		'--tlui-cmt-marker-shadow-hover',
		'0 1px 2px hsl(0 0% 0% / 32%), 0 2px 6px hsl(0 0% 0% / 14%), inset 0 0 0 1px panel-contrast',
		'comments.css:554',
	],
	['--tlui-cmt-marker-hover-scale', '1.08', 'comments.css:557'],
	['--tlui-cmt-marker-transition', '0.08s ease', 'comments.css:558'],
	['--tlui-cmt-draft-avatar-centre', 'calc(4px + var(--tlui-cmt-pin-size) / 2)', 'canvas.css:458'],
]

const DOTS: ReadonlyArray<{
	name: string
	family: string
	size: string
	colour: string
	ring: string
	source: string
}> = [
	{
		name: 'CountBadge',
		family: 'commenting',
		size: '28px · the marker size',
		colour: 'text-1',
		ring: 'marker shadow',
		source: 'comments.css:404',
	},
	{
		name: 'CommentPin',
		family: 'commenting',
		size: '28px · the marker size',
		colour: 'panel',
		ring: 'marker shadow',
		source: 'comments.css:374',
	},
	{
		name: 'agent badge',
		family: 'dotcom',
		size: '9px',
		colour: 'panel',
		ring: '1px panel',
		source: 'comment-byline.module.css:56',
	},
	{
		name: 'bell badge',
		family: 'dotcom',
		size: '7px',
		colour: 'selected',
		ring: '2px sidebar colour',
		source: 'notifications.module.css:94',
	},
	{
		name: 'unread dot',
		family: 'dotcom',
		size: '7px',
		colour: 'selected',
		ring: 'none',
		source: 'notifications.module.css:68',
	},
	{
		name: 'new dot',
		family: 'dotcom',
		size: '6px',
		colour: 'selected',
		ring: 'none',
		source: 'sidebar.module.css:352',
	},
]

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
.page__lede code, .section__note code { font-family: ui-monospace, monospace; font-size: 0.92em; background: var(--tl-color-low); padding: 1px 4px; border-radius: 3px; }
.section { margin-bottom: 48px; }
.section__title { font-size: 18px; font-weight: 600; margin: 0 0 6px; }
.section__note { font-size: 13px; line-height: 1.6; color: var(--tl-color-text-1); margin: 0 0 16px; max-width: 760px; }
.stats { display: flex; gap: 32px; flex-wrap: wrap; }
.stat__n { font-size: 28px; font-weight: 700; font-family: ui-monospace, monospace; }
.stat[data-accent] .stat__n { color: var(--tl-color-warning, #cb4b16); }
.stat__label { font-size: 12px; color: var(--tl-color-text-3); }
.row { display: flex; gap: 12px; align-items: center; }
.stage260 { width: 260px; text-align: left; position: relative; }
.text { font-size: 12px; }
.bellStage { display: flex; padding: 4px; background: var(--tla-color-sidebar); border-radius: 6px; }
.sidebarStage { width: 240px; padding: 4px; background: var(--tla-color-sidebar); border-radius: 6px; }
.matrix { border-collapse: collapse; font-size: 12px; font-family: ui-monospace, monospace; width: 100%; max-width: 1100px; }
.matrix th, .matrix td { text-align: left; padding: 6px 14px 6px 0; border-bottom: 1px solid var(--tl-color-divider); vertical-align: top; }
.matrix th { color: var(--tl-color-text-3); font-weight: 500; }
`
