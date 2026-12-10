import type { CommentAuthor, CommentListItemProps, ReactionSummary } from '@tldraw/commenting'

export function noop() {}

export const ADA: CommentAuthor = { name: 'Ada Lovelace', color: '#e85d75' }
export const GRACE: CommentAuthor = { name: 'Grace Hopper', color: '#4465e9' }

const AUTHORS: Record<string, CommentAuthor> = { ada: ADA, grace: GRACE }

export function resolveAuthor(id: string): CommentAuthor {
	return AUTHORS[id] ?? { name: id }
}

export function hoursAgo(h: number) {
	return new Date(Date.now() - h * 60 * 60 * 1000).toISOString()
}

export const REACTIONS: ReactionSummary[] = [
	{
		emoji: '👍',
		count: 2,
		active: true,
		reactors: [
			{ name: 'You', you: true },
			{ name: 'Grace Hopper', you: false },
		],
	},
	{ emoji: '🎉', count: 1, active: false, reactors: [{ name: 'Ada Lovelace', you: false }] },
]

export const LIST_ITEMS: CommentListItemProps[] = [
	{
		id: 'a',
		author: ADA,
		preview: 'Can we line these two frames up?',
		date: hoursAgo(2),
		count: 3,
		reactions: REACTIONS,
	},
	{
		id: 'b',
		author: GRACE,
		preview: 'Moved the legend under the chart.',
		date: hoursAgo(26),
		resolved: true,
	},
]

export const THREAD = [
	{ author: ADA, body: 'Can we line these two frames up?', date: hoursAgo(2), you: false },
	{ author: GRACE, body: 'Done — snapped to the grid.', date: hoursAgo(1), you: true },
]
