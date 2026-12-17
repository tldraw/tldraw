import { CommentAuthor, CommentingContext } from '@tldraw/commenting'

// A stand-in user directory. Replace with your identity provider (SSO) and real people.
export const PEOPLE: Record<string, CommentAuthor> = {
	dana: { name: 'Dana (designer)', color: '#EC5E41' },
	lee: { name: 'Lee (product)', color: '#4465E9' },
	agent: { name: 'Agent', color: '#0E9F6E' },
}

export const CURRENT_USER_ID = 'dana'

export const commenting: CommentingContext = {
	currentUserId: CURRENT_USER_ID,
	resolveAuthor: (id) => PEOPLE[id] ?? { name: id },
}
