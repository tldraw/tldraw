import {
	LIBRARY_PREVIEW_ITEM_COUNT,
	libraryName,
	type TlaFileLibrary,
	type TlaLibrary,
	type TlaLibraryItem,
	type TlaLibraryItemThumbnail,
} from '@tldraw/dotcom-shared'
import { getIndicesAbove, type IndexKey, type JsonObject } from '@tldraw/utils'
import { atom, computed } from 'tldraw'
import { vi } from 'vitest'
import type { TldrawApp } from '../../app/TldrawApp'

type Row = Omit<TlaLibrary, 'fileCount' | 'itemCount'> & { items: TlaLibraryItem[] }

/** A promise each request or mutation waits on while a test holds it, until it's let through. */
function createHold() {
	let open: (passes: boolean) => void = () => {}
	const passes = new Promise<boolean>((resolve) => {
		open = resolve
	})
	return { passes, release: () => open(true), fail: () => open(false) }
}

/**
 * Stands in for what TldrawAppLibrariesSource and TldrawAppFileLibrariesSource talk to: the app's
 * libraries query, a file's fileLibraries query and the mutators, and the sync worker's routes
 * behind `fetch`. Rows change at once, as Zero applies a mutation locally. Stored content is kept
 * in a map, and thumbnails at made-up public URLs. `otherRows` are libraries of workspaces the user
 * isn't in, seen only when added to a file; the user can edit every file but `readOnlyFiles`. Files
 * are in the first workspace unless `fileWorkspaces` says otherwise. A library's `fileCount` is
 * counted from `fileLibraries`, as Postgres's triggers keep it. The libraries query has synced
 * unless `librariesLoaded` is set false.
 *
 * A test can hold the server's confirmation of mutations (`holdServer`, failing it rolls the
 * mutations back), the worker's answers (`holdRequests`, failing them answers 500) and the arrival
 * of rows the worker inserts (`holdWorkerRows`).
 */
export function createFakeLibrariesBackend({
	userId = 'user_me',
	workspaces = [{ id: 'acme', name: 'Acme' }],
}: { userId?: string; workspaces?: { id: string; name: string }[] } = {}) {
	const rows = atom<Row[]>('fake library rows', [])
	const otherRows = atom<Row[]>('fake library rows of other workspaces', [])
	const fileLibraries = atom<TlaFileLibrary[]>('fake file libraries', [])
	// As the libraries queries have them: with their counts, and only their first items.
	const withFileCounts = (all: Row[]) => {
		const added = fileLibraries.get()
		return all.map((row) => ({
			...row,
			items: row.items.slice(0, LIBRARY_PREVIEW_ITEM_COUNT),
			itemCount: row.items.length,
			fileCount: added.filter((fl) => fl.libraryId === row.id).length,
		}))
	}
	const libraryRows = computed('fake library rows with file counts', () =>
		withFileCounts(rows.get())
	)
	const readOnlyFiles = new Set<string>()
	const librariesLoaded = atom('fake libraries loaded', true)
	// The workspace each file is in: the first of `workspaces` unless set.
	const fileWorkspaces = atom('fake file workspaces', new Map<string, string>())
	const contents = new Map<string, string>()
	let uploads = 0
	const upload = () => `https://content.test/thumbnail-${++uploads}-png`
	const newThumbnail = (light: boolean, dark: boolean): TlaLibraryItemThumbnail | null => {
		if (!light) return null
		return dark ? { light: upload(), dark: upload() } : upload()
	}
	const memberships = [
		{
			groupId: userId,
			role: 'owner',
			group: { name: 'Home' },
			groupMembers: [{ userId, userName: 'Me' }],
		},
		...workspaces.map((w) => ({
			groupId: w.id,
			role: 'member',
			group: { name: w.name },
			groupMembers: [{ userId, userName: 'Me' }],
		})),
	]
	const isMember = (groupId: string) => memberships.some((m) => m.groupId === groupId)

	let serverHold: ReturnType<typeof createHold> | undefined
	let requestHold: ReturnType<typeof createHold> | undefined
	let rowHold: ReturnType<typeof createHold> | undefined
	const showMutationRejectionToast = vi.fn()
	const trackEvent = vi.fn()

	const done = (rollback: () => void) => {
		const forbidden = { type: 'error', error: { type: 'app', message: 'forbidden' } }
		const server = serverHold
			? serverHold.passes.then((passes) => {
					if (passes) return { type: 'success' }
					rollback()
					return forbidden
				})
			: Promise.resolve({ type: 'success' })
		return { client: Promise.resolve({ type: 'success' }), server }
	}
	const rejected = () => {
		const result = Promise.resolve({ type: 'error', error: { type: 'app', message: 'forbidden' } })
		return { client: result, server: result }
	}
	// Applies a mutation locally, as Zero does, to be rolled back if the server rejects it.
	const change = (apply: () => void) => {
		const before = rows.get()
		apply()
		return done(() => rows.set(before))
	}
	const updateRow = (id: string, change: (row: Row) => Row) =>
		rows.update((all) => all.map((row) => (row.id === id ? change(row) : row)))
	// A starter pack's copy becomes an ordinary library once it changes, as the mutators make it.
	const withoutPackId = (row: Row): Row => {
		if (row.meta.packId === undefined) return row
		const { packId: _packId, ...meta } = row.meta
		return { ...row, meta }
	}
	const clearPackId = (id: string) => updateRow(id, withoutPackId)
	const libraryOfItem = (id: string) =>
		rows.get().find((row) => row.items.some((i) => i.id === id))?.id
	const updateItem = (id: string, change: (item: TlaLibraryItem) => TlaLibraryItem) =>
		rows.update((all) =>
			all.map((row) => ({ ...row, items: row.items.map((i) => (i.id === id ? change(i) : i)) }))
		)

	const mutate = {
		library: {
			create: ({ id, name, owningGroupId, meta }: any) => {
				if (!isMember(owningGroupId)) return rejected()
				return change(() =>
					rows.update((all) => [
						...all,
						{
							id,
							name: libraryName(name),
							owningGroupId,
							meta,
							isDefault: false,
							createdBy: userId,
							createdAt: all.length,
							updatedAt: 0,
							items: [],
						},
					])
				)
			},
			rename: ({ id, name }: any) =>
				change(() => {
					updateRow(id, (row) => ({ ...row, name }))
					clearPackId(id)
				}),
			delete: ({ id }: any) =>
				change(() => {
					rows.update((all) => all.filter((row) => row.id !== id))
					fileLibraries.update((all) => all.filter((fl) => fl.libraryId !== id))
				}),
			ensureDefault: ({ id, name }: any) => {
				if (rows.get().some((row) => row.isDefault && row.owningGroupId === userId)) {
					return change(() => {})
				}
				return change(() =>
					rows.update((all) => [
						...all,
						{
							id,
							name,
							owningGroupId: userId,
							meta: {},
							isDefault: true,
							createdBy: userId,
							createdAt: all.length,
							updatedAt: 0,
							items: [],
						},
					])
				)
			},
		},
		file_library: {
			add: ({ fileId, libraryId }: any) => {
				const row = rows.get().find((r) => r.id === libraryId)
				if (readOnlyFiles.has(fileId) || !row || row.isDefault) return rejected()
				if (fileLibraries.get().some((fl) => fl.fileId === fileId && fl.libraryId === libraryId)) {
					return change(() => {})
				}
				return change(() =>
					fileLibraries.update((all) => [
						...all,
						{ fileId, libraryId, addedBy: userId, addedAt: Date.now(), sortIndex: null },
					])
				)
			},
			reorder: ({ fileId, libraryIds }: any) => {
				if (readOnlyFiles.has(fileId)) return rejected()
				const sortIndexes = getIndicesAbove(null, libraryIds.length)
				return change(() =>
					fileLibraries.update((all) =>
						all.map((fl) => {
							const at = fl.fileId === fileId ? libraryIds.indexOf(fl.libraryId) : -1
							return at === -1 ? fl : { ...fl, sortIndex: sortIndexes[at] }
						})
					)
				)
			},
			remove: ({ fileId, libraryId, deleteIfDisposable }: any) => {
				if (readOnlyFiles.has(fileId)) return rejected()
				const row = rows.get().find((r) => r.id === libraryId)
				const inOtherFiles = fileLibraries
					.get()
					.some((fl) => fl.libraryId === libraryId && fl.fileId !== fileId)
				const deletes =
					deleteIfDisposable &&
					row &&
					!row.isDefault &&
					isMember(row.owningGroupId) &&
					(row.items.length === 0 || (row.meta.packId !== undefined && !inOtherFiles))
				return change(() => {
					fileLibraries.update((all) =>
						all.filter((fl) => !(fl.fileId === fileId && fl.libraryId === libraryId))
					)
					if (deletes) rows.update((all) => all.filter((r) => r.id !== libraryId))
				})
			},
		},
		library_item: {
			update: ({ id, name, meta }: any) =>
				change(() => {
					const libraryId = libraryOfItem(id)
					updateItem(id, (item) => ({
						...item,
						...(name === undefined ? {} : { name }),
						...(meta === undefined ? {} : { meta: { ...item.meta, ...meta } }),
					}))
					if (libraryId) clearPackId(libraryId)
				}),
			delete: ({ id }: any) =>
				change(() => {
					const libraryId = libraryOfItem(id)
					rows.update((all) =>
						all.map((row) => ({ ...row, items: row.items.filter((i) => i.id !== id) }))
					)
					if (libraryId) clearPackId(libraryId)
				}),
			reorder: ({ id, index }: any) =>
				change(() => {
					const libraryId = libraryOfItem(id)
					updateItem(id, (item) => ({ ...item, index }))
					if (libraryId) clearPackId(libraryId)
				}),
			move: ({ id, libraryId }: any) => {
				const item = rows
					.get()
					.flatMap((row) => row.items)
					.find((i) => i.id === id)!
				return change(() => {
					rows.update((all) =>
						all.map((row) => ({
							...row,
							items:
								row.id === libraryId
									? [...row.items, { ...item, libraryId, index: indexesAfter(row.items, 1)[0] }]
									: row.items.filter((i) => i.id !== id),
						}))
					)
					clearPackId(item.libraryId)
					clearPackId(libraryId)
				})
			},
		},
	}

	const indexesAfter = (items: TlaLibraryItem[], n: number) =>
		getIndicesAbove((items.at(-1)?.index ?? null) as IndexKey | null, n)
	const newItem = (
		id: string,
		index: string,
		libraryId: string,
		name: string | null,
		thumbnail: TlaLibraryItemThumbnail | null,
		meta: JsonObject
	): TlaLibraryItem => ({
		id,
		libraryId,
		index,
		name,
		thumbnail,
		createdBy: userId,
		createdAt: Date.now(),
		updatedAt: Date.now(),
		meta,
	})
	const insertRows = (insert: () => void) => {
		if (rowHold) rowHold.passes.then(insert)
		else insert()
	}

	const routes = async (url: string, init: RequestInit = {}): Promise<Response> => {
		if (requestHold && !(await requestHold.passes)) return new Response(null, { status: 500 })
		let match = url.match(/^\/api\/app\/libraries\/([^/]+)\/items$/)
		if (match && init.method === 'POST') {
			const form = init.body as FormData
			const listed: { id: string; name?: string }[] = JSON.parse(form.get('items') as string)
			const libraryId = match[1]
			const now = Date.now()
			const indexes = indexesAfter(
				rows.get().find((row) => row.id === libraryId)?.items ?? [],
				listed.length
			)
			const items = listed.map(({ id, name }, index) => ({
				...newItem(
					id,
					indexes[index],
					libraryId,
					name ?? null,
					newThumbnail(
						form.get(`thumbnail:${id}`) instanceof Blob,
						form.get(`darkThumbnail:${id}`) instanceof Blob
					),
					JSON.parse((form.get(`meta:${id}`) as string | null) ?? '{}')
				),
				createdAt: now + index,
			}))
			const keepsPackId =
				form.get('fillsPackCopy') === 'true' &&
				rows.get().find((row) => row.id === libraryId)?.createdBy === userId
			insertRows(() =>
				updateRow(libraryId, (row) => {
					const filled = { ...row, items: [...row.items, ...items] }
					return keepsPackId ? filled : withoutPackId(filled)
				})
			)
			for (const item of items) contents.set(item.id, form.get(`content:${item.id}`) as string)
			return Response.json({
				items: items.map(({ id, index, createdAt, thumbnail }) => ({
					id,
					index,
					createdAt,
					thumbnail,
				})),
			})
		}
		match = url.match(/^\/api\/app\/libraries\/([^/]+)\/copy$/)
		if (match && init.method === 'POST') {
			const { owningGroupId, id, name, itemIds } = JSON.parse(init.body as string)
			const source = rows.get().find((row) => row.id === match![1])!
			const items = source.items.flatMap((item) => {
				const copyId: string | undefined = itemIds[item.id]
				if (!copyId) return []
				const { thumbnail } = item
				contents.set(copyId, contents.get(item.id)!)
				return [
					newItem(
						copyId,
						item.index,
						id,
						item.name,
						newThumbnail(thumbnail !== null, typeof thumbnail === 'object' && thumbnail !== null),
						item.meta
					),
				]
			})
			insertRows(() =>
				rows.update((all) => [
					...all,
					{
						...withoutPackId(source),
						id,
						name: name === undefined ? source.name : libraryName(name),
						owningGroupId,
						isDefault: false,
						createdAt: all.length,
						items,
					},
				])
			)
			return Response.json({ id })
		}
		match = url.match(/^\/api\/app\/library-items\/([^/]+)\/content$/)
		if (match) {
			const stored = contents.get(match[1])
			return stored === undefined ? new Response(null, { status: 404 }) : new Response(stored)
		}
		return new Response(null, { status: 404 })
	}
	const fetchSpy = vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
		routes(String(input), init)
	)

	const watchFileLibraries = vi.fn((fileId: string) => ({
		rows: computed(`fake file libraries ${fileId}`, () => {
			const added = fileLibraries.get().filter((fl) => fl.fileId === fileId)
			return withFileCounts([...rows.get(), ...otherRows.get()]).flatMap((row) => {
				const own = added.filter((fl) => fl.libraryId === row.id)
				const isMyDefault = row.isDefault && row.owningGroupId === userId
				return isMyDefault || own.length > 0 ? [{ ...row, fileLibraries: own }] : []
			})
		}),
		stop: vi.fn(),
	}))

	// One library's items, as the libraryItems query has them. Synced at once unless held.
	let itemsHold: ReturnType<typeof createHold> | undefined
	const watchLibraryItems = vi.fn((libraryId: string) => {
		const loaded = atom(`fake library items loaded ${libraryId}`, !itemsHold)
		if (itemsHold) void itemsHold.passes.then(() => loaded.set(true))
		return {
			items: computed(`fake library items ${libraryId}`, () =>
				loaded.get()
					? ([...rows.get(), ...otherRows.get()].find((row) => row.id === libraryId)?.items ?? [])
					: []
			),
			loaded,
			stop: vi.fn(),
		}
	})

	const toasts = { addToast: vi.fn() }
	// Like the app's, `msg` doesn't track the locale: only `locale$` does.
	const locale$ = atom('fake app locale', 'en')
	const translations = new Map<string, Record<string, string>>()
	const app = {
		userId,
		toasts,
		z: { mutate },
		getHomeWorkspaceId: () => userId,
		getWorkspaceMemberships: () => memberships,
		getWorkspaceMembership: (id: string) => memberships.find((m) => m.groupId === id),
		getLibraryRows: () => libraryRows.get(),
		areLibrariesLoaded: () => librariesLoaded.get(),
		watchFileLibraries,
		watchLibraryItems,
		canUpdateFile: (fileId: string) => !readOnlyFiles.has(fileId),
		getFile: (fileId: string) => ({
			id: fileId,
			owningGroupId: fileWorkspaces.get().get(fileId) ?? workspaces[0]?.id ?? userId,
		}),
		locale$,
		msg: (message: { defaultMessage: string }) =>
			translations.get(locale$.__unsafe__getWithoutCapture())?.[message.defaultMessage] ??
			message.defaultMessage,
		showMutationRejectionToast,
		trackEvent,
	} as unknown as TldrawApp

	return {
		app,
		rows,
		otherRows,
		fileLibraries,
		readOnlyFiles,
		librariesLoaded,
		fileWorkspaces,
		locale$,
		translations,
		watchFileLibraries,
		watchLibraryItems,
		holdLibraryItems: () => (itemsHold = createHold()),
		contents,
		fetch: fetchSpy,
		getToken: async () => 'token',
		showMutationRejectionToast,
		trackEvent,
		toasts,
		holdServer: () => (serverHold = createHold()),
		holdRequests: () => (requestHold = createHold()),
		holdWorkerRows: () => (rowHold = createHold()),
	}
}
