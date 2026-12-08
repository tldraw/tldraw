import type { CommentAuthor } from '@tldraw/mentions'
import { isValidElement, type ReactElement } from 'react'
import type { TLComment } from 'tldraw'
import { describe, expect, it } from 'vitest'
import { absoluteThreadLink, toCardProps } from './thread-view'

const AUTHOR: CommentAuthor = { name: 'Ada' }

function comment(overrides: Partial<TLComment> = {}): TLComment {
	return {
		id: 'comment:1',
		typeName: 'comment',
		threadId: 'comment-thread:1',
		pageId: 'page:one',
		authorId: 'user:1',
		body: { type: 'doc', content: [] },
		createdAt: Date.parse('2026-07-30T12:00:00.000Z'),
		editedAt: null,
		meta: {},
		...overrides,
	} as unknown as TLComment
}

const context = {
	currentUserId: 'user:1',
	resolveAuthor: (id: string) => (id === 'user:1' ? AUTHOR : undefined),
}

const resolveName = (id: string) => context.resolveAuthor(id)?.name

describe('toCardProps', () => {
	it('marks your own comments and resolves the author', () => {
		const card = toCardProps(comment(), context, {}, resolveName)
		expect(card.you).toBe(true)
		expect(card.author).toBe(AUTHOR)
		expect(card.date).toBe('2026-07-30T12:00:00.000Z')
		expect(card.edited).toBe(false)
	})

	it('falls back to the unknown author when the id does not resolve', () => {
		const card = toCardProps(comment({ authorId: 'user:gone' }), context, {}, resolveName)
		expect(card.you).toBe(false)
		expect(card.author).toEqual({ name: 'Someone' })
	})

	it('leaves the byline and avatar to the card when no slots are set', () => {
		const card = toCardProps(comment(), context, {}, resolveName)
		expect(card.byline).toBeUndefined()
		expect(card.renderAvatar).toBeUndefined()
	})

	it('renders the Avatar slot for the author, with the id they were resolved from', () => {
		const Avatar = () => null
		const card = toCardProps(comment(), context, { Avatar }, resolveName)
		const avatar = card.renderAvatar?.(AUTHOR) as ReactElement<Record<string, unknown>>
		expect(avatar.type).toBe(Avatar)
		expect(avatar.props).toEqual({ author: AUTHOR, authorId: 'user:1' })
	})

	it('renders the CommentByline slot with the byline props and the comment record', () => {
		const CommentByline = () => null
		const record = comment({ editedAt: Date.parse('2026-07-30T13:00:00.000Z') })
		const card = toCardProps(record, context, { CommentByline }, resolveName)
		expect(isValidElement(card.byline)).toBe(true)
		const byline = card.byline as ReactElement<Record<string, unknown>>
		expect(byline.type).toBe(CommentByline)
		expect(byline.props).toEqual({
			author: AUTHOR,
			date: '2026-07-30T12:00:00.000Z',
			edited: true,
			renderAvatar: undefined,
			comment: record,
		})
	})

	it('hands the CommentByline slot the Avatar slot, so a spread into Byline keeps it', () => {
		const Avatar = () => null
		const CommentByline = () => null
		const card = toCardProps(comment(), context, { Avatar, CommentByline }, resolveName)
		const byline = card.byline as ReactElement<{
			renderAvatar: NonNullable<typeof card.renderAvatar>
		}>
		expect(byline.props.renderAvatar).toBe(card.renderAvatar)
		expect(byline.props.renderAvatar).toBeTypeOf('function')
		const avatar = byline.props.renderAvatar(AUTHOR) as ReactElement
		expect(avatar.type).toBe(Avatar)
		expect(avatar.props).toEqual({ author: AUTHOR, authorId: 'user:1' })
	})
})

describe('absoluteThreadLink', () => {
	const BASE = 'https://example.com/f/abc123?page=2'

	// A host's `getThreadHref` is an href — the sidebar rows use it as one — so it's allowed to be
	// relative. Copying that verbatim would put "/f/abc123?comment=…" on someone's clipboard.
	it('resolves a root-relative href against the current document', () => {
		expect(absoluteThreadLink('/f/abc123?comment=comment-thread%3A1', BASE)).toBe(
			'https://example.com/f/abc123?comment=comment-thread%3A1'
		)
	})

	it('leaves an already absolute href alone', () => {
		const href = 'https://other.example/f/xyz?comment=comment-thread%3A1'
		expect(absoluteThreadLink(href, BASE)).toBe(href)
	})

	it('preserves the base path for a query-only href', () => {
		expect(absoluteThreadLink('?comment=comment-thread%3A1', BASE)).toBe(
			'https://example.com/f/abc123?comment=comment-thread%3A1'
		)
	})

	// Better a link that's odd than a copy button that silently does nothing.
	it('copies an unparseable href as-is', () => {
		expect(absoluteThreadLink('::not a url::', '::also not::')).toBe('::not a url::')
	})
})
