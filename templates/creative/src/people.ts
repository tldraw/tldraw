import { CommentAuthor } from '@tldraw/commenting'
import { atom } from 'tldraw'

// A stand-in user directory. Replace with your identity provider (SSO) and real people.
export const PEOPLE: Record<string, CommentAuthor & { role: 'team' | 'client' }> = {
	maya: { name: 'Maya (creative)', color: '#EC5E41', role: 'team' },
	sam: { name: 'Sam (art director)', color: '#4465E9', role: 'team' },
	client: { name: 'Client reviewer', color: '#0E9F6E', role: 'client' },
}

export const currentUserId = atom('current user', 'maya')

export function isClientView() {
	return PEOPLE[currentUserId.get()]?.role === 'client'
}

export function resolveAuthor(id: string): CommentAuthor {
	return PEOPLE[id] ?? { name: id }
}
