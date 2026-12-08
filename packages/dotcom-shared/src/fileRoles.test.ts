import { describe, expect, it } from 'vitest'
import { canEditFile, getFileRole, onBeforeCommit } from './fileRoles'

describe('getFileRole', () => {
	const file = (shared: boolean, sharedLinkType: string) => ({ shared, sharedLinkType })

	it('makes anyone in the owning workspace an editor, shared or not', () => {
		expect(getFileRole(file(false, 'edit'), 'member')).toBe('editor')
		expect(getFileRole(file(true, 'view'), 'owner')).toBe('editor')
	})

	it('gives a guest nothing on an unshared file', () => {
		expect(getFileRole(file(false, 'edit'), null)).toBe(null)
		expect(getFileRole(file(false, 'edit'), 'nonsense')).toBe(null)
	})

	it('makes a guest an editor only on an edit link', () => {
		expect(getFileRole(file(true, 'edit'), null)).toBe('editor')
		expect(getFileRole(file(true, 'view'), null)).toBe('viewer')
		expect(getFileRole(file(true, 'legacy'), null)).toBe('viewer')
	})
})

describe('canEditFile', () => {
	it('lets only an editor edit', () => {
		expect(canEditFile('editor')).toBe(true)
		expect(canEditFile('viewer')).toBe(false)
		expect(canEditFile('commenter')).toBe(false)
		expect(canEditFile(null)).toBe(false)
	})
})

describe('onBeforeCommit', () => {
	const diff = (part: 'added' | 'updated' | 'removed', typeName: string) => {
		const r = { id: `${typeName}:a`, typeName }
		return {
			added: {},
			updated: {},
			removed: {},
			[part]: { [r.id]: part === 'updated' ? [r, r] : r },
		} as any
	}
	const check = (
		part: 'added' | 'updated' | 'removed',
		typeName: string,
		role: string | null,
		userId: string | null = 'a'
	) => onBeforeCommit({ diff: diff(part, typeName), userId, role })
	const types = ['shape', 'asset', 'page', 'document', 'binding', 'comment', 'other']
	const rejected = { reason: 'viewers cannot edit' }

	it('allows an editor everything', () => {
		for (const typeName of types) {
			expect(check('added', typeName, 'editor')).toBe(null)
			expect(check('removed', typeName, 'editor')).toBe(null)
		}
	})

	it('rejects a viewer everything', () => {
		for (const typeName of types) {
			expect(check('added', typeName, 'viewer')).toEqual(rejected)
			expect(check('updated', typeName, 'viewer')).toEqual(rejected)
			expect(check('removed', typeName, 'viewer')).toEqual(rejected)
		}
	})

	it("lets a viewer write their own user record, and no one else's", () => {
		expect(check('added', 'user', 'viewer')).toBe(null)
		expect(check('updated', 'user', 'viewer')).toBe(null)
		expect(check('removed', 'user', 'viewer')).toEqual(rejected)
		expect(check('updated', 'user', 'viewer', 'b')).toEqual(rejected)
		expect(check('added', 'user', 'viewer', null)).toEqual(rejected)
	})

	it('rejects a signed-out viewer a record named for no one', () => {
		const r = { id: 'user:null', typeName: 'user' }
		const added = { added: { [r.id]: r }, updated: {}, removed: {} } as any
		expect(onBeforeCommit({ diff: added, userId: null, role: 'viewer' })).toEqual(rejected)
	})

	it('rejects a role it does not know', () => {
		expect(check('added', 'shape', 'commenter')).toEqual(rejected)
		expect(check('added', 'comment', 'toString')).toEqual(rejected)
	})

	it('allows everything when the room named no role', () => {
		expect(check('added', 'shape', null)).toBe(null)
	})
})
