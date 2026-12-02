import { describe, expect, it } from 'vitest'
import {
	FilePermission,
	canInFile,
	checkFileCommit,
	getFilePermissions,
	getFileRole,
} from './fileRoles'

describe('getFileRole', () => {
	const file = (shared: boolean, sharedLinkType: string) => ({ shared, sharedLinkType })

	it('makes anyone in the owning workspace a member, shared or not', () => {
		expect(getFileRole(file(false, 'edit'), 'member')).toBe('member')
		expect(getFileRole(file(true, 'view'), 'owner')).toBe('member')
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

describe('canInFile', () => {
	it('keeps file settings from an edit-link guest', () => {
		expect(canInFile('editor', 'edit-shapes')).toBe(true)
		expect(canInFile('editor', 'comment')).toBe(true)
		expect(canInFile('editor', 'manage-file')).toBe(false)
		expect(canInFile('member', 'manage-file')).toBe(true)
	})

	it('grants a viewer, and no role, nothing', () => {
		expect(getFilePermissions('viewer')).toEqual([])
		expect(getFilePermissions(null)).toEqual([])
	})
})

describe('checkFileCommit', () => {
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
		permissions: readonly FilePermission[] | null,
		userId: string | null = 'a'
	) => checkFileCommit({ diff: diff(part, typeName), userId, permissions, get: () => undefined })
	const viewer = getFilePermissions('viewer')
	const editor = getFilePermissions('editor')

	it('allows an editor everything', () => {
		for (const typeName of ['shape', 'asset', 'page', 'document', 'binding', 'comment', 'other']) {
			expect(check('added', typeName, editor)).toBe(null)
		}
	})

	it('rejects a viewer with the permission they lack', () => {
		expect(check('added', 'shape', viewer)).toEqual({ reason: 'create-shapes' })
		expect(check('updated', 'asset', viewer)).toEqual({ reason: 'edit-shapes' })
		expect(check('removed', 'page', viewer)).toEqual({ reason: 'delete-page' })
		expect(check('updated', 'document', viewer)).toEqual({ reason: 'edit-page' })
		expect(check('added', 'binding', viewer)).toEqual({ reason: 'edit-shapes' })
		expect(check('added', 'comment-reaction', viewer)).toEqual({ reason: 'comment' })
		expect(check('added', 'other', viewer)).toEqual({ reason: 'edit-shapes' })
	})

	it("lets a viewer write their own user record, and no one else's", () => {
		expect(check('added', 'user', viewer)).toBe(null)
		expect(check('updated', 'user', viewer)).toBe(null)
		expect(check('removed', 'user', viewer)).toEqual({ reason: 'edit-shapes' })
		expect(check('updated', 'user', viewer, 'b')).toEqual({ reason: 'edit-shapes' })
		expect(check('added', 'user', viewer, null)).toEqual({ reason: 'edit-shapes' })
	})

	it('judges comments apart from the canvas', () => {
		expect(check('added', 'comment', ['comment'])).toBe(null)
		expect(check('added', 'shape', ['comment'])).toEqual({ reason: 'create-shapes' })
	})

	it('allows everything when the room named no permissions', () => {
		expect(check('added', 'shape', null)).toBe(null)
	})
})
