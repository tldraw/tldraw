import { QueryResultType } from '@rocicorp/zero'
import {
	CanvasComments,
	CanvasCommentsSidebar,
	CommentAuthor,
	CommentingContext,
	filterMentionMembers,
	MentionMember,
} from '@tldraw/commenting'
import { McpMentionableAgent, queries } from '@tldraw/dotcom-shared'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { defineMessages, F, fetch, useDialogs, useEditor, useTranslation, useValue } from 'tldraw'
import { routes } from '../../../routeDefs'
import { TldrawApp } from '../../app/TldrawApp'
import { useMaybeApp } from '../../hooks/useAppState'
import { useCommentTracking } from '../../hooks/useCommentTracking'
import { useTldrawAppUiEvents } from '../../utils/app-ui-events'
import { TlaSignInDialog } from '../dialogs/TlaSignInDialog'
import { TlaCtaButton } from '../TlaCtaButton/TlaCtaButton'
import { latestForeignReactionAt } from '../TlaSidebar/components/commentNotifications'
import { editorMessages } from './editor-messages'
import { ResolveCommentAuthorContext } from './resolveCommentAuthorContext'

type FileComments = QueryResultType<typeof queries.fileComments>
type FileVisitors = QueryResultType<typeof queries.fileVisitors>

const commentMessages = defineMessages({
	// Matches the notifications panel and the toolkit's own byline default for an unnamed author.
	unknownAuthor: { defaultMessage: 'Someone' },
})

/**
 * dotcom's comments layer: a thin consumer of `@tldraw/commenting`'s `<CanvasComments>`.
 * All the flow (tool, pins, thread popovers, composer, rich-text bodies) lives in the toolkit;
 * dotcom only supplies the pieces that are its own — the signed-in user's id, an author resolver
 * (current user from preferences, other authors from the Zero comments query's denormalized
 * author fields, with live presence as a fallback for users who haven't committed a comment yet,
 * e.g. a draft composer's byline), and comment read status from Zero's read receipts.
 *
 * Read status and author names come from a Zero query scoped to this one file (not the app-level
 * notifications feed, which is bounded to recent comments), so every unread pin resolves however
 * old the comment is.
 */
export function CommentsOnCanvas({ fileId }: { fileId: string }) {
	const msg = useTranslation()
	const editor = useEditor()
	const app = useMaybeApp()
	const currentUserId = app?.userId ?? null
	useCommentTracking()
	// Guests who signed in by email have no name yet, so their roster rows would be blank. Name them
	// the same way the rest of the commenting UI names an author it can't resolve.
	const unknownAuthor = msg(commentMessages.unknownAuthor)

	const currentUser = useValue(
		'current user',
		(): CommentAuthor => {
			if (!app) return { name: 'You' }
			const prefs = app.tlUser.userPreferences.get()
			return {
				name: prefs.name || 'You',
				color: prefs.color ?? undefined,
			}
		},
		[app]
	)

	// This file's comments (denormalized author fields + the caller's read receipts), and everyone
	// who has opened it (identity denormalized onto their file_visitor row — see migration 044) so
	// past viewers — not just workspace members — can be @-mentioned.
	const fileComments = useFileQuery<FileComments>(app, fileId, queries.fileComments)
	const fileVisitors = useFileQuery<FileVisitors>(app, fileId, queries.fileVisitors)

	const commentAuthors = useMemo(() => {
		const authors = new Map<string, CommentAuthor>()
		for (const c of fileComments) {
			if (c.authorName) {
				authors.set(c.authorId, {
					name: c.authorName,
					color: c.authorColor || undefined,
				})
			}
		}
		return authors
	}, [fileComments])

	// Ids of unread comments: others' comments with no read receipt, plus own comments whose
	// newest foreign reaction postdates the receipt — so opening the thread writes/advances the
	// receipt and clears the "reacted to your comment" notification. Zero comment row ids are
	// TLComment record ids verbatim, so these map straight onto store records.
	const unreadCommentIds = useMemo(() => {
		const ids = new Set<string>()
		for (const c of fileComments) {
			if (c.authorId !== currentUserId) {
				if (!c.read) ids.add(c.id)
			} else {
				const latestForeign = latestForeignReactionAt(c.reactions, currentUserId)
				if (latestForeign !== undefined && latestForeign > (c.read?.readAt ?? -Infinity))
					ids.add(c.id)
			}
		}
		return ids
	}, [fileComments, currentUserId])

	// Presence changes on every cursor move, dozens of times a second, but the id → name/color it
	// derives to almost never does. Holding the Map's identity keeps the computed's epoch still, so
	// cursor movement doesn't re-render the pins overlay and sidebar.
	const presenceAuthorsRef = useRef<Map<string, CommentAuthor>>(new Map())
	const presenceAuthors = useValue(
		'presence authors',
		() => {
			const authors = new Map<string, CommentAuthor>()
			for (const p of editor.store.query.records('instance_presence').get()) {
				if (p.userName) {
					authors.set(p.userId.replace(/^user:/, ''), { name: p.userName, color: p.color })
				}
			}
			if (presenceAuthorsEqual(presenceAuthorsRef.current, authors)) {
				return presenceAuthorsRef.current
			}
			presenceAuthorsRef.current = authors
			return authors
		},
		[editor]
	)
	// The @-mention roster: the members of the workspace that owns this file.
	const mentionMembers = useValue(
		'mention members',
		() => {
			if (!app) return []
			const workspaceId = app.getFile(fileId)?.owningGroupId
			if (!workspaceId) return []
			const membership = app.getWorkspaceMembership(workspaceId)
			if (!membership) return []
			return membership.groupMembers.map((m) => ({
				id: m.userId,
				name: m.userName || unknownAuthor,
				color: m.userColor,
				you: m.userId === app.userId,
			}))
		},
		[app, fileId, unknownAuthor]
	)
	// The past-viewer half of the roster: everyone who has opened this file. Their rows are trigger-
	// written from the user row, so a blank userName is a nameless guest rather than a missing
	// join — same fallback as members. The query already excludes the current user, so `you` is
	// never set here.
	const viewerMembers = useMemo(
		() =>
			fileVisitors.map((v) => ({
				id: v.userId,
				name: v.userName || unknownAuthor,
				color: v.userColor || undefined,
			})),
		[fileVisitors, unknownAuthor]
	)
	const { agents, refreshAgents } = useMentionableAgents(app ? fileId : null)
	// The full @-mention roster: workspace members plus any past viewer who isn't already a member.
	// Members win on id collision: both sources are trigger-synced to the user row, but member
	// entries carry the `you` flag, so they're the richer representation of the same identity.
	// Agents go straight after the current user: the picker shows only its first few rows, and in a
	// large workspace they would never be among them.
	const roster = useMemo(() => {
		const byId = new Map<string, MentionMember>(mentionMembers.map((m) => [m.id, m]))
		for (const v of viewerMembers) {
			if (!byId.has(v.id)) byId.set(v.id, v)
		}
		const people = [...byId.values()]
		return [
			...people.filter((m) => m.you),
			...agentMentionMembers(agents),
			...people.filter((m) => !m.you),
		]
	}, [mentionMembers, viewerMembers, agents])
	// Roster authors keyed by id — a MentionMember is a CommentAuthor. The roster is the id→name
	// source for a mentioned member or viewer who's committed no comment and isn't currently present —
	// without it, they resolve to nothing and render as the byline default rather than their name.
	const memberAuthors = useMemo(
		() => new Map<string, CommentAuthor>(roster.map((m) => [m.id, m])),
		[roster]
	)
	// Resolve an id to current display info from the sources the client has: self, comment
	// authors, live presence, and the mention roster (workspace members and past viewers). Returns
	// undefined when none can resolve the id (e.g. a deleted account) — the client has no global user
	// directory — so the toolkit falls back to a mention's stored label, or a generic byline default.
	const resolveAuthor = useCallback(
		(id: string): CommentAuthor | undefined => {
			if (id === currentUserId) return currentUser
			return commentAuthors.get(id) ?? presenceAuthors.get(id) ?? memberAuthors.get(id)
		},
		[currentUserId, currentUser, commentAuthors, presenceAuthors, memberAuthors]
	)
	const isCommentUnread = useCallback(
		(commentId: string) => unreadCommentIds.has(commentId),
		[unreadCommentIds]
	)
	const onCommentsRead = useCallback(
		(commentIds: string[]) => app?.markCommentsRead(commentIds),
		[app]
	)
	const getMentionSuggestions = useCallback(
		(query: string) => {
			// The picker has just opened: an agent that subscribed since the last look shows next time.
			if (query === '') refreshAgents()
			return filterMentionMembers(roster, query)
		},
		[roster, refreshAgents]
	)
	// A thread's deep link into this file, so surfaces can offer open-in-new-tab.
	const getThreadHref = useCallback(
		(threadId: string) => `${routes.tlaFile(fileId)}?comment=${encodeURIComponent(threadId)}`,
		[fileId]
	)

	// Both surfaces read the same context — the signed-in user, the author resolver, read status —
	// so it's built once here and spread into each rather than repeated on both.
	const commenting = useMemo(
		(): CommentingContext => ({
			currentUserId,
			resolveAuthor,
			isCommentUnread: app ? isCommentUnread : undefined,
			onCommentsRead: app ? onCommentsRead : undefined,
			getMentionSuggestions,
			getThreadHref,
		}),
		[
			app,
			currentUserId,
			resolveAuthor,
			isCommentUnread,
			onCommentsRead,
			getMentionSuggestions,
			getThreadHref,
		]
	)

	return (
		<ResolveCommentAuthorContext.Provider value={resolveAuthor}>
			<CanvasComments {...commenting} />
			<CanvasCommentsSidebar {...commenting} />
		</ResolveCommentAuthorContext.Provider>
	)
}

/** A live view of a Zero query scoped to one file, resubscribed when the file changes and
 *  destroyed on unmount. */
function useFileQuery<T extends readonly unknown[]>(
	app: TldrawApp | null,
	fileId: string,
	query: (args: { fileId: string }) => unknown
): T {
	const [data, setData] = useState<T>([] as unknown as T)
	useEffect(() => {
		if (!app) return
		const view = app.materializeQuery<T>(query({ fileId }))
		setData(view.data)
		const unlisten = view.addListener((next) => setData(next as T))
		return () => {
			unlisten()
			view.destroy()
		}
	}, [app, fileId, query])
	return data
}

const AGENTS_REFRESH_INTERVAL_MS = 5_000

/**
 * The MCP agents the signed-in user can @-mention on this board: each has a live subscription to
 * its mentions, which the sync worker keeps. They come and go without the board changing, so they
 * are refetched when the tab regains focus (the user is likely back from the agent's own app) and
 * when the picker opens.
 */
function useMentionableAgents(fileId: string | null) {
	const [agents, setAgents] = useState<McpMentionableAgent[]>([])
	const lastFetchAt = useRef(0)

	const refreshAgents = useCallback(() => {
		if (!fileId) return
		const now = Date.now()
		if (now - lastFetchAt.current < AGENTS_REFRESH_INTERVAL_MS) return
		lastFetchAt.current = now
		fetch(`/api/app/file/${encodeURIComponent(fileId)}/mentionable-agents`)
			.then(async (response) => {
				if (!response.ok) return
				const { agents: next } = (await response.json()) as { agents: McpMentionableAgent[] }
				setAgents((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next))
			})
			// The roster just stays as it was.
			.catch(() => {})
	}, [fileId])

	useEffect(() => {
		setAgents([])
		lastFetchAt.current = 0
		refreshAgents()
		window.addEventListener('focus', refreshAgents)
		return () => window.removeEventListener('focus', refreshAgents)
	}, [refreshAgents])

	return { agents, refreshAgents }
}

/**
 * Agents as picker rows. A label is what tells two sessions of one agent apart, so it only shows
 * when there are two. Someone else's agent, which only the `mcp_mention_any_agent` flag lists,
 * always says whose it is.
 */
function agentMentionMembers(agents: McpMentionableAgent[]): MentionMember[] {
	const mineByName = new Map<string, number>()
	for (const agent of agents) {
		if (agent.mine) mineByName.set(agent.name, (mineByName.get(agent.name) ?? 0) + 1)
	}
	return agents.map((agent) => {
		let secondary: string | undefined
		if (!agent.mine) secondary = `(${[agent.ownerName, agent.label].filter(Boolean).join(', ')})`
		else if ((mineByName.get(agent.name) ?? 0) > 1) secondary = `(${agent.label})`
		return { id: agent.id, name: agent.name, secondary }
	})
}

/** Value equality for the presence-author maps: same ids, each with the same name and color. */
function presenceAuthorsEqual(
	a: ReadonlyMap<string, CommentAuthor>,
	b: ReadonlyMap<string, CommentAuthor>
): boolean {
	if (a.size !== b.size) return false
	for (const [id, author] of b) {
		const prev = a.get(id)
		if (!prev || prev.name !== author.name || prev.color !== author.color) return false
	}
	return true
}

/** Anon viewers read comments but don't compose — the toolkit's `ComposerFallback` slot holds
 *  this sign-in prompt (registered via `CommentTool.configure` in `TlaEditor`). */
export function SignInToComment() {
	const msg = useTranslation()
	const editor = useEditor()
	// Fallback slots render for every non-composing session; the CTA is only honest for a
	// signed-out visitor on an editable canvas — signing in unlocks nothing on view-only.
	const isReadonly = useValue('isReadonly', () => editor.getIsReadonly(), [editor])
	const app = useMaybeApp()
	const { addDialog } = useDialogs()
	const trackEvent = useTldrawAppUiEvents()
	if (isReadonly || app) return null
	return (
		<TlaCtaButton
			canvas
			data-testid="tla-sign-in-to-comment-button"
			onClick={() => {
				trackEvent('sign-up-clicked', {
					source: 'comments',
					ctaMessage: msg(editorMessages.signInToComment),
				})
				addDialog({ component: TlaSignInDialog })
			}}
		>
			<F {...editorMessages.signInToComment} />
		</TlaCtaButton>
	)
}
