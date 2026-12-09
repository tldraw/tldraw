import { describe, expect, it } from 'vitest'
import { getTestMigration } from './__tests__/migrationTestUtils'
import { storeMigrations, storeVersions } from './store-migrations'

describe('storeMigrations', () => {
	it('has valid migration sequence structure', () => {
		expect(storeMigrations.sequenceId).toBe('com.tldraw.store')
		expect(storeMigrations.retroactive).toBe(false)
		expect(storeMigrations.sequence.length).toBeGreaterThan(0)

		// Verify all migrations have required fields
		for (const migration of storeMigrations.sequence) {
			expect(migration.id).toBeDefined()
			expect(migration.scope).toBeDefined()
			expect(migration.up).toBeInstanceOf(Function)
		}
	})
})

describe('RemoveUserDocument migration', () => {
	const { up } = getTestMigration(storeVersions.RemoveUserDocument)

	it('removes records whose type contains user_document, including user_document_meta', () => {
		const store = {
			'user_document:123': { typeName: 'user_document' },
			'user_document_meta:456': { typeName: 'user_document_meta' }, // Also matches due to substring
			'document:789': { typeName: 'document' },
			'instance:abc': { typeName: 'instance' },
		}

		const result = up(store)

		expect(result['user_document:123']).toBeUndefined()
		expect(result['user_document_meta:456']).toBeUndefined() // Uses match() which finds substring
		expect(result['document:789']).toBeDefined()
		expect(result['instance:abc']).toBeDefined()
	})
})
