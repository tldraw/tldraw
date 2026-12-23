import { DatabaseSync } from 'node:sqlite'
import { DocumentRecordType, PageRecordType, TLDOCUMENT_ID, TLRecord } from '@tldraw/tlschema'
import { ZERO_INDEX_KEY } from '@tldraw/utils'
import { describe, expect, it, vi } from 'vitest'
import {
	contractRecords,
	contractSchema,
	makeContractSnapshot,
	makePage,
	registerStorageContractTests,
} from '../test/storageContractSuite'
import { MAX_TOMBSTONES } from './InMemorySyncStorage'
import { NodeSqliteWrapper } from './NodeSqliteWrapper'
import { SQLiteSyncStorage } from './SQLiteSyncStorage'

function createWrapper(config?: { tablePrefix?: string }) {
	return new NodeSqliteWrapper(new DatabaseSync(':memory:'), config)
}

describe('SQLiteSyncStorage', () => {
	registerStorageContractTests({
		create: (opts) => new SQLiteSyncStorage<TLRecord>({ sql: createWrapper(), ...opts }),
	})

	describe('persistence and initialization', () => {
		it('[SQ1] data persists across re-instantiation over the same database', () => {
			const sql = createWrapper()
			const storage = new SQLiteSyncStorage<TLRecord>({
				sql,
				snapshot: makeContractSnapshot(contractRecords),
			})
			const newPage = makePage('persisted')
			storage.transaction((txn) => txn.set(newPage.id, newPage))

			const reopened = new SQLiteSyncStorage<TLRecord>({ sql })
			expect(reopened.getClock()).toBe(1)
			expect(reopened.getSnapshot().documents).toEqual(
				expect.arrayContaining([
					...makeContractSnapshot(contractRecords).documents,
					{ state: newPage, lastChangedClock: 1 },
				])
			)
			expect(reopened.getSnapshot().documents).toHaveLength(3)
		})

		it('[SQ1] sweeps pre-partition object-lane rows out of the documents table on reopen', () => {
			// a database written before the objects table existed: object-lane records (here
			// 'page' stands in) live in the documents table
			const sql = createWrapper()
			const storage = new SQLiteSyncStorage<TLRecord>({
				sql,
				snapshot: makeContractSnapshot(contractRecords),
			})
			const extraPage = makePage('legacy')
			storage.transaction((txn) => txn.set(extraPage.id, extraPage))
			expect(storage.getSnapshot().documents).toHaveLength(3)

			// reopening with objectTypes moves the rows into the objects partition
			const reopened = new SQLiteSyncStorage<TLRecord>({ sql, objectTypes: ['page'] })
			expect(reopened.getSnapshot().documents.map((d) => d.state.typeName)).toEqual(['document'])
			expect(
				reopened
					.getObjectsSnapshot()
					.map((d) => d.state.id)
					.sort()
			).toEqual([contractRecords[1].id, extraPage.id].sort())
			// lastChangedClock survives the move
			expect(
				reopened.getObjectsSnapshot().find((d) => d.state.id === extraPage.id)?.lastChangedClock
			).toBe(1)
		})

		it('[SQ1] honors the table prefix', () => {
			const sql = createWrapper({ tablePrefix: 'tldraw_' })
			const storage = new SQLiteSyncStorage<TLRecord>({
				sql,
				snapshot: makeContractSnapshot(contractRecords, { documentClock: 7 }),
			})
			expect(storage.getClock()).toBe(7)
			// the prefixed tables exist; the unprefixed ones do not
			expect(sql.prepare('SELECT count(*) as count FROM tldraw_documents').all()).toEqual([
				{ count: 2 },
			])
			expect(() => sql.prepare('SELECT count(*) as count FROM documents').all()).toThrow()
		})

		it('[SQ2] a provided snapshot wipes and replaces existing data', () => {
			const sql = createWrapper()
			const storage = new SQLiteSyncStorage<TLRecord>({
				sql,
				snapshot: makeContractSnapshot(contractRecords, { documentClock: 10 }),
			})
			const extra = makePage('extra')
			storage.transaction((txn) => txn.set(extra.id, extra))

			const replacement = makeContractSnapshot([contractRecords[0]], { documentClock: 3 })
			const reinitialized = new SQLiteSyncStorage<TLRecord>({ sql, snapshot: replacement })
			expect(reinitialized.getClock()).toBe(3)
			expect(reinitialized.getSnapshot().documents.map((d) => d.state.id)).toEqual([
				contractRecords[0].id,
			])
		})

		it('[SQ2] accepts a StoreSnapshot and converts it', () => {
			const sql = createWrapper()
			const storage = new SQLiteSyncStorage<TLRecord>({
				sql,
				snapshot: {
					store: {
						[TLDOCUMENT_ID]: contractRecords[0],
						[contractRecords[1].id]: contractRecords[1],
					} as any,
					schema: contractSchema.serialize(),
				},
			})
			const snapshot = storage.getSnapshot()
			expect(snapshot.documentClock).toBe(0)
			expect(snapshot.documents.length).toBe(2)
			expect(snapshot.documents.every((d) => d.lastChangedClock === 0)).toBe(true)
			expect(snapshot.tombstones).toEqual({})
		})
	})

	describe('clock handling vs the in-memory implementation', () => {
		it('[SQ3] takes documentClock verbatim, without clamping to lastChangedClock', () => {
			const storage = new SQLiteSyncStorage<TLRecord>({
				sql: createWrapper(),
				snapshot: makeContractSnapshot(contractRecords, {
					documents: [
						{ state: contractRecords[0], lastChangedClock: 10 },
						{ state: contractRecords[1], lastChangedClock: 3 },
					],
					documentClock: 3,
				}),
			})
			expect(storage.getClock()).toBe(3)
		})

		it('[SQ3] takes tombstoneHistoryStartsAtClock verbatim and keeps tombstones with an empty history window', () => {
			const storage = new SQLiteSyncStorage<TLRecord>({
				sql: createWrapper(),
				snapshot: makeContractSnapshot(contractRecords, {
					tombstones: { 'shape:deleted1': 5 },
					tombstoneHistoryStartsAtClock: 15,
					documentClock: 15,
				}),
			})
			const snapshot = storage.getSnapshot()
			expect(snapshot.tombstoneHistoryStartsAtClock).toBe(15)
			expect(snapshot.tombstones).toEqual({ 'shape:deleted1': 5 })
		})
	})

	describe('static methods', () => {
		it('[SQ4] hasBeenInitialized is false for an empty database and true once initialized', () => {
			const sql = createWrapper()
			expect(SQLiteSyncStorage.hasBeenInitialized(sql)).toBe(false)
			new SQLiteSyncStorage<TLRecord>({ sql, snapshot: makeContractSnapshot(contractRecords) })
			expect(SQLiteSyncStorage.hasBeenInitialized(sql)).toBe(true)
		})

		it('[SQ4] hasBeenInitialized respects the table prefix', () => {
			const sql = createWrapper({ tablePrefix: 'test_' })
			expect(SQLiteSyncStorage.hasBeenInitialized(sql)).toBe(false)
			new SQLiteSyncStorage<TLRecord>({ sql, snapshot: makeContractSnapshot(contractRecords) })
			expect(SQLiteSyncStorage.hasBeenInitialized(sql)).toBe(true)
		})

		it('[SQ5] getDocumentClock returns null when uninitialized, the persisted clock afterwards', () => {
			const sql = createWrapper()
			expect(SQLiteSyncStorage.getDocumentClock(sql)).toBe(null)

			const storage = new SQLiteSyncStorage<TLRecord>({
				sql,
				snapshot: makeContractSnapshot(contractRecords, { documentClock: 42 }),
			})
			expect(SQLiteSyncStorage.getDocumentClock(sql)).toBe(42)

			const newPage = makePage('test_page')
			storage.transaction((txn) => txn.set(newPage.id, newPage))
			expect(SQLiteSyncStorage.getDocumentClock(sql)).toBe(43)
		})
	})

	describe('storage format migrations', () => {
		it('[SQ6] stores document state as JSON-encoded BLOBs', () => {
			const sql = createWrapper()
			new SQLiteSyncStorage<TLRecord>({
				sql,
				snapshot: makeContractSnapshot(contractRecords),
			})
			const row = sql
				.prepare<{ state: Uint8Array }>('SELECT state FROM documents WHERE id = ?')
				.all(TLDOCUMENT_ID as any)[0]
			// node:sqlite may hand back a Uint8Array from another realm, so avoid instanceof
			expect(typeof row.state).not.toBe('string')
			expect(ArrayBuffer.isView(row.state)).toBe(true)
			expect(JSON.parse(new TextDecoder().decode(row.state))).toEqual(contractRecords[0])
		})

		it('[SQ6] migrates v1 databases (TEXT column) to BLOB, preserving data', () => {
			// simulate a database created by the v1 schema
			const db = new DatabaseSync(':memory:')
			db.exec(`
				CREATE TABLE documents (
					id TEXT PRIMARY KEY,
					state TEXT NOT NULL,
					lastChangedClock INTEGER NOT NULL
				);
				CREATE INDEX idx_documents_lastChangedClock ON documents(lastChangedClock);
				CREATE TABLE tombstones (
					id TEXT PRIMARY KEY,
					clock INTEGER NOT NULL
				);
				CREATE INDEX idx_tombstones_clock ON tombstones(clock);
				CREATE TABLE metadata (
					migrationVersion INTEGER NOT NULL,
					documentClock INTEGER NOT NULL,
					tombstoneHistoryStartsAtClock INTEGER NOT NULL,
					schema TEXT NOT NULL
				);
				INSERT INTO metadata (migrationVersion, documentClock, tombstoneHistoryStartsAtClock, schema)
				VALUES (1, 5, 0, '${JSON.stringify(contractSchema.serialize()).replace(/'/g, "''")}');
			`)
			const doc = DocumentRecordType.create({ id: TLDOCUMENT_ID })
			const page = PageRecordType.create({
				id: PageRecordType.createId('migrated_page'),
				name: 'Migrated Page',
				index: ZERO_INDEX_KEY,
			})
			const insert = db.prepare(
				'INSERT INTO documents (id, state, lastChangedClock) VALUES (?, ?, ?)'
			)
			insert.run(doc.id, JSON.stringify(doc), 1)
			insert.run(page.id, JSON.stringify(page), 2)
			db.exec("INSERT INTO tombstones (id, clock) VALUES ('shape:deleted', 3)")

			const storage = new SQLiteSyncStorage<TLRecord>({ sql: new NodeSqliteWrapper(db) })

			const snapshot = storage.getSnapshot()
			expect(snapshot.documentClock).toBe(5)
			expect(
				db.prepare('SELECT id, typeof(state) AS format FROM documents ORDER BY id').all()
			).toEqual([
				{ id: doc.id, format: 'blob' },
				{ id: page.id, format: 'blob' },
			])
			expect(snapshot.documents).toEqual(
				expect.arrayContaining([
					{ state: doc, lastChangedClock: 1 },
					{ state: page, lastChangedClock: 2 },
				])
			)
			expect(snapshot.tombstones).toEqual({ 'shape:deleted': 3 })

			// still writable after migration
			const newPage = makePage('new_after_migration')
			storage.transaction((txn) => txn.set(newPage.id, newPage))
			expect(storage.getSnapshot().documents).toContainEqual({
				state: newPage,
				lastChangedClock: 6,
			})
		})

		it('reads the document clock once for a push', () => {
			const storage = new SQLiteSyncStorage<TLRecord>({ sql: createWrapper() })
			const readClock = vi.spyOn(storage, 'getClock')
			const result = storage.transaction((txn) => {
				const page = makePage('moved')
				txn.set(page.id, page)
				txn.setPushReceipt!('author', 0)
				expect(txn.getClock()).toBe(1)
			})
			expect(result.documentClock).toBe(1)
			expect(readClock).toHaveBeenCalledTimes(1)
		})

		it('reads the clock again if a nested transaction moves it or rolls back', () => {
			const db = new DatabaseSync(':memory:')
			const sql = new NodeSqliteWrapper(db)
			// Like a Durable Object, this wrapper supports nested transactions.
			sql.transaction = (run) => {
				db.exec('SAVEPOINT txn')
				try {
					return run()
				} catch (error) {
					db.exec('ROLLBACK TO txn')
					throw error
				} finally {
					db.exec('RELEASE txn')
				}
			}
			const storage = new SQLiteSyncStorage<TLRecord>({ sql })
			const page = makePage('nested')
			const result = storage.transaction((outer) => {
				expect(() =>
					storage.transaction((inner) => {
						inner.set(page.id, page)
						expect(outer.getClock()).toBe(1)
						throw new Error('abort')
					})
				).toThrow('abort')
				expect(outer.getClock()).toBe(0)
				storage.transaction((inner) => inner.set(page.id, page))
				outer.set(page.id, { ...page, name: 'edited' })
				expect(outer.getClock()).toBe(2)
			})
			expect(result.documentClock).toBe(storage.getClock())
			expect(result.documentClock).toBe(2)
			db.close()
		})

		it('[SQ6] rolls back an interrupted v3 upgrade and can resume it', () => {
			const db = new DatabaseSync(':memory:')
			const sql = new NodeSqliteWrapper(db)
			const before = new SQLiteSyncStorage<TLRecord>({ sql })
			const drawing = before.getSnapshot()
			db.exec(`
				DROP TABLE push_receipts;
				ALTER TABLE metadata DROP COLUMN receiptEpoch;
				ALTER TABLE metadata DROP COLUMN receiptCount;
				UPDATE metadata SET migrationVersion = 3;
				CREATE TABLE push_receipts (blocked);
			`)
			expect(() => new SQLiteSyncStorage({ sql })).toThrow()
			expect(db.prepare('SELECT migrationVersion FROM metadata').get()?.migrationVersion).toBe(3)
			db.exec('DROP TABLE push_receipts')
			const after = new SQLiteSyncStorage<TLRecord>({ sql })
			expect(after.getSnapshot()).toEqual(drawing)
			expect(after.getSnapshot({ includePushReceipts: true }).pushReceipts!.entries).toEqual([])
			db.close()
		})

		it('[SQ6] fresh databases start at migration version 4', () => {
			const sql = createWrapper()
			new SQLiteSyncStorage<TLRecord>({ sql, snapshot: makeContractSnapshot(contractRecords) })
			const row = sql
				.prepare<{ migrationVersion: number }>('SELECT migrationVersion FROM metadata')
				.all()[0]
			expect(row?.migrationVersion).toBe(4)
		})
	})

	describe('tombstone pruning robustness', () => {
		const makeTombstones = (count: number) => {
			const tombstones: Record<string, number> = {}
			for (let i = 0; i < count; i++) tombstones[`shape:doc${i}`] = i + 1
			return tombstones
		}
		function makeOverfullStorage() {
			const db = new DatabaseSync(':memory:')
			const storage = new SQLiteSyncStorage<TLRecord>({
				sql: new NodeSqliteWrapper(db),
				snapshot: makeContractSnapshot(contractRecords, {
					tombstones: makeTombstones(MAX_TOMBSTONES + 500),
					documentClock: MAX_TOMBSTONES + 501,
					tombstoneHistoryStartsAtClock: 0,
				}),
			})
			return { db, storage, prune: (storage as any).pruneTombstones as { (): void; flush(): void } }
		}

		it('[SS18] a prune that fires after the database was closed does not throw', () => {
			const { db, storage, prune } = makeOverfullStorage()
			const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
			try {
				// a delete schedules the throttled prune; the host then closes everything
				storage.transaction((txn) => txn.delete(contractRecords[1].id))
				db.close()
				// the throttle timer fires later, from outside any caller that could catch it
				expect(() => prune.flush()).not.toThrow()
				expect(consoleSpy).toHaveBeenCalledWith('Failed to prune tombstones', expect.anything())
			} finally {
				consoleSpy.mockRestore()
			}
		})

		it('[SS18] a prune whose delete fails leaves the history clock where it was', () => {
			const { storage, prune } = makeOverfullStorage()
			const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
			try {
				const stmts = (storage as any).stmts
				const originalRun = stmts.deleteTombstonesBefore.run
				stmts.deleteTombstonesBefore.run = () => {
					throw new Error('SQLITE_BUSY: database is locked')
				}
				prune()
				expect(() => prune.flush()).not.toThrow()
				stmts.deleteTombstonesBefore.run = originalRun

				// neither half of the prune applied: the history start was not advanced past
				// tombstones that still exist
				const snapshot = storage.getSnapshot()
				expect(snapshot.tombstoneHistoryStartsAtClock).toBe(0)
				expect(Object.keys(snapshot.tombstones!).length).toBe(MAX_TOMBSTONES + 500)
			} finally {
				consoleSpy.mockRestore()
			}
		})
	})
})
