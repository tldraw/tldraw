import { describe, expect, expectTypeOf, it } from 'vitest'
import {
	TLPermission,
	defaultPermissions,
	pagePermissions,
	shapePermissions,
} from './permission-types'

describe('permission lists', () => {
	it('list every built-in permission once, in a group', () => {
		// fails to compile when a built-in permission is added without a group
		expectTypeOf<(typeof defaultPermissions)[number]>().toEqualTypeOf<TLPermission>()
		expect(defaultPermissions).toEqual([...shapePermissions, ...pagePermissions])
		expect(new Set(defaultPermissions).size).toBe(defaultPermissions.length)
	})
})
