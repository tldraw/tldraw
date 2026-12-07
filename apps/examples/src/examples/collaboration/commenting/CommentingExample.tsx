import {
	CommentAuthor,
	commentingHostCapability,
	createCommentingPlugins,
	filterMentionMembers,
	MentionMember,
} from '@tldraw/commenting'
import { createTldrawPlugins, definePlugin, Tldraw } from 'tldraw'
import '@tldraw/commenting/commenting.css'
import 'tldraw/tldraw.css'

// A demo avatar image (inline SVG) so one author shows an image instead of a colored initial.
const ADA_AVATAR =
	'data:image/svg+xml,' +
	encodeURIComponent(
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28"><rect width="28" height="28" fill="#0E9F6E"/><circle cx="14" cy="11" r="5" fill="#fff"/><ellipse cx="14" cy="24" rx="9" ry="7" fill="#fff"/></svg>`
	)

// The people who can be @-mentioned. A real app would pull this from its own roster; the composer
// filters this list as you type after `@`. Ids match the author directory below.
const MEMBERS: MentionMember[] = [
	{ id: 'me', name: 'You', color: '#EC5E41', you: true },
	{ id: 'ada', name: 'Ada Lovelace', color: '#0E9F6E', image: ADA_AVATAR },
	{ id: 'grace', name: 'Grace Hopper', color: '#4465E9' },
	{ id: 'alan', name: 'Alan Turing', color: '#9C1FBE' },
]

// A tiny local user directory so the flow shows names, colors, and images instead of ids. A real
// app would resolve these from its own identity system.
const AUTHORS: Record<string, CommentAuthor> = Object.fromEntries(MEMBERS.map((m) => [m.id, m]))
const resolveAuthor = (id: string): CommentAuthor => AUTHORS[id] ?? { name: id }

// [1]
const hostPlugin = definePlugin({
	id: 'exampleCommentingHost',
	provides: { host: commentingHostCapability },
	setup() {
		return {
			host: {
				getContext: () => ({
					currentUserId: 'me',
					resolveAuthor,
					getMentionSuggestions: (query: string) => filterMentionMembers(MEMBERS, query),
				}),
			},
		}
	},
})

// [2]
const plugins = [
	...createTldrawPlugins(),
	...createCommentingPlugins({ enableRegions: true }),
	hostPlugin,
]

export default function CommentingExample() {
	return (
		<div className="tldraw__editor">
			<Tldraw plugins={plugins} />
		</div>
	)
}

/*
[1]
Only the app knows who is signed in, so it provides the commenting host: the viewer's id, how
author ids become names, and the @-mention roster. `getContext` is reactive, so a real app can read
its session signals here and commenting updates when the user signs in or out.

[2]
`createCommentingPlugins` is all of commenting. The model plugin adds the comment record types to
the store, the comment tool with its options, the `comment` command on `c`, and the rules that keep
threads on their shapes. The view plugin draws pins, threads and the composer in front of the canvas,
and adds the comment tool to the quick actions and the context menu. Region comments are off by
default; here `enableRegions` turns them on.
*/
