import { describe, expect, expectTypeOf, it } from 'vitest'
import {
	TLPermission,
	commentPermissions,
	allPermissions,
	pagePermissions,
	shapePermissions,
} from './permission-types'

describe('permission lists', () => {
	it('list every built-in permission once, in a group', () => {
		// fails to compile when a built-in permission is added without a group
		expectTypeOf<(typeof allPermissions)[number]>().toEqualTypeOf<TLPermission>()
		expect(allPermissions).toEqual([...shapePermissions, ...pagePermissions, ...commentPermissions])
		expect(new Set(allPermissions).size).toBe(allPermissions.length)
	})
})
