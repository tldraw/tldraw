import { DB } from '@tldraw/dotcom-shared'
import {
	CompiledQuery,
	DatabaseConnection,
	Kysely,
	PostgresAdapter,
	PostgresIntrospector,
	PostgresQueryCompiler,
	QueryResult,
} from 'kysely'
import { vi } from 'vitest'

/**
 * Real Kysely whose driver records SQL (incl. begin/commit/rollback) and returns the queued result
 * sets in order, then empty ones; an Error queued in a result set's place is thrown. Real, not a stub builder: the SQL itself (joins, `COLLATE "C"`)
 * is usually what's under test.
 */
export function createFakeKysely(resultSets: (unknown[] | Error)[] = []) {
	const queries: CompiledQuery[] = []
	const queued = [...resultSets]
	const destroy = vi.fn(async () => {})
	const connection: DatabaseConnection = {
		async executeQuery<R>(compiled: CompiledQuery<unknown>): Promise<QueryResult<R>> {
			queries.push(compiled)
			const result = queued.shift() ?? []
			if (result instanceof Error) throw result
			return { rows: result as R[] }
		},
		async *streamQuery() {},
	}
	const db = new Kysely<DB>({
		dialect: {
			createAdapter: () => new PostgresAdapter(),
			createIntrospector: (instance) => new PostgresIntrospector(instance),
			createQueryCompiler: () => new PostgresQueryCompiler(),
			createDriver: () => ({
				async init() {},
				async acquireConnection() {
					return connection
				},
				async beginTransaction() {
					queries.push(CompiledQuery.raw('begin'))
				},
				async commitTransaction() {
					queries.push(CompiledQuery.raw('commit'))
				},
				async rollbackTransaction() {
					queries.push(CompiledQuery.raw('rollback'))
				},
				async releaseConnection() {},
				destroy,
			}),
		},
	})
	return { db, queries, destroy }
}

/** Read a parameterized multi-row insert by its column names so values cannot migrate between items. */
export function insertedRows(query: CompiledQuery) {
	const columns = query.sql.match(/^insert into "[^"]+" \(([^)]+)\) values /)?.[1]
	if (!columns) throw new Error('Expected a parameterized insert: ' + query.sql)
	const names = columns.split(', ').map((column) => column.replaceAll('"', ''))
	const values = query.sql.split(' values ')[1].split(' on conflict ')[0].split(' returning ')[0]
	return [...values.matchAll(/\(([^)]+)\)/g)].map(([, row]) => {
		const params = row.split(', ')
		if (params.length !== names.length) throw new Error('Expected one parameter per column')
		return Object.fromEntries(
			names.map((name, i) => {
				const match = params[i].match(/^\$(\d+)$/)
				if (!match) throw new Error('Expected a bound parameter, got ' + params[i])
				return [name, query.parameters[Number(match[1]) - 1]]
			})
		)
	})
}
