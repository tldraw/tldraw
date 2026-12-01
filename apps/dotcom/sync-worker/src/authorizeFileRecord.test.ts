import { RecordsDiff } from '@tldraw/store'
import {
	RecordOpType,
	TLSocketRoom,
	WebSocketMinimal,
	getTlsyncProtocolVersion,
} from '@tldraw/sync-core'
import {
	DocumentRecordType,
	PageRecordType,
	TLDOCUMENT_ID,
	TLComment,
	TLCommentThread,
	TLNoteShape,
	TLOnBeforeCommit,
	TLPageId,
	TLRecord,
	TLShape,
	createComment,
	createCommentThread,
	createShapeId,
	createTLSchema,
	toRichText,
} from '@tldraw/tlschema'
import { describe, expect, it, vi } from 'vitest'
import {
	SessionMeta,
	checkFileRecords,
	getNotesToRestamp,
	restampNotes,
} from './authorizeFileRecord'

const pageId = 'page:test' as TLPageId

function check(
	userId: string | null,
	changes: {
		added?: TLComment[] | TLCommentThread[]
		updated?: [TLComment, TLComment][]
		removed?: TLCommentThread[]
	}
) {
	const byId = <T extends { id: string }>(records: T[] = []) =>
		Object.fromEntries(records.map((r) => [r.id, r]))
	return checkFileRecords({
		diff: {
			added: byId(changes.added as TLComment[]),
			updated: Object.fromEntries((changes.updated ?? []).map(([a, b]) => [a.id, [a, b]])),
			removed: byId(changes.removed),
		} as RecordsDiff<TLComment | TLCommentThread>,
		userId,
		get: () => undefined,
	})
}

describe('checkFileRecords', () => {
	// The comment/thread policy itself is tested in @tldraw/sync-collaboration; these only verify
	// the check is wired in with the pushing user.
	describe('comment check wiring', () => {
		const thread = createCommentThread({
			pageId,
			anchor: { type: 'page' },
			createdBy: 'real-bob',
		})
		const comment = (authorId: string) =>
			createComment({ threadId: thread.id, pageId, authorId, body: toRichText('hi') })

		it('allows a comment attributed to the pushing user', () => {
			expect(check('real-bob', { added: [comment('real-bob')] })).toBeNull()
		})

		it('rejects a comment attributed to someone else', () => {
			expect(check('real-bob', { added: [comment('client-claims-alice')] })).not.toBeNull()
		})

		it('rejects thread hard-deletes (deletion is soft)', () => {
			expect(check('real-bob', { removed: [thread] })).not.toBeNull()
		})
	})

	describe('agent byline', () => {
		const thread = createCommentThread({ pageId, anchor: { type: 'page' }, createdBy: 'bob' })
		const agent = { id: 'agent-1', name: 'Claude', client: 'claude' }
		const plain = createComment({
			threadId: thread.id,
			pageId,
			authorId: 'bob',
			body: toRichText('hi'),
		})
		const badged: TLComment = { ...plain, meta: { mcpAgent: agent } }
		const edit = (comment: TLComment, meta: TLComment['meta']): TLComment => ({
			...comment,
			body: toRichText('edited'),
			meta,
		})

		it('rejects a client create that badges a comment as an agent', () => {
			expect(check('bob', { added: [badged] })).not.toBeNull()
		})

		it('rejects a client update that adds the badge', () => {
			expect(check('bob', { updated: [[plain, edit(plain, { mcpAgent: agent })]] })).not.toBeNull()
		})

		it('rejects a client update that changes the badge', () => {
			expect(
				check('bob', {
					updated: [[badged, edit(badged, { mcpAgent: { ...agent, name: 'Someone else' } })]],
				})
			).not.toBeNull()
		})

		it('allows an update that keeps the badge unchanged', () => {
			expect(
				check('bob', { updated: [[badged, edit(badged, { mcpAgent: { ...agent } })]] })
			).toBeNull()
		})

		it('allows an update that drops the badge', () => {
			expect(check('bob', { updated: [[badged, edit(badged, {})]] })).toBeNull()
		})

		it('allows a create with other meta', () => {
			expect(check('bob', { added: [{ ...plain, meta: { other: 1 } }] })).toBeNull()
		})
	})
})

describe('note attribution', () => {
	function makeNote(textLastEditedBy: string | null): TLNoteShape {
		return {
			id: createShapeId('note1'),
			typeName: 'shape',
			type: 'note',
			x: 0,
			y: 0,
			rotation: 0,
			index: 'a1' as TLNoteShape['index'],
			parentId: 'page:test' as TLNoteShape['parentId'],
			isLocked: false,
			opacity: 1,
			meta: {},
			props: {
				color: 'black',
				richText: toRichText('hello'),
				size: 'm',
				font: 'draw',
				align: 'middle',
				verticalAlign: 'middle',
				labelColor: 'black',
				growY: 0,
				fontSizeAdjustment: 1,
				url: '',
				scale: 1,
				textLastEditedBy,
			},
		}
	}

	function makeGeo(): TLShape {
		const note = makeNote(null)
		const { textLastEditedBy: _, ...props } = note.props
		return { ...note, id: createShapeId('geo1'), type: 'geo', props } as unknown as TLShape
	}

	function updateNote(userId: string | null, prev: TLShape, next: TLShape) {
		return checkFileRecords({
			diff: { added: {}, updated: { [prev.id]: [prev, next] }, removed: {} },
			userId,
			get: () => undefined,
		})
	}

	const restampIds = (userId: string | null, ...created: TLShape[]) =>
		getNotesToRestamp(
			{ puts: Object.fromEntries(created.map((r) => [r.id, r])), deletes: [] },
			userId
		)

	it('re-stamps a create with foreign attribution instead of rejecting imported notes', () => {
		const note = makeNote('real-alice')
		expect(
			checkFileRecords({
				diff: { added: { [note.id]: note }, updated: {}, removed: {} },
				userId: 'real-bob',
				get: () => undefined,
			})
		).toBeNull()
		expect(restampIds('real-bob', note)).toEqual([note.id])
		// an anonymous session clears it
		expect(restampIds(null, note)).toEqual([note.id])
	})

	it('leaves a create attributed to the user, or with no attribution', () => {
		expect(restampIds('real-bob', makeNote('real-bob'), makeNote(null), makeGeo())).toEqual([])
		expect(restampIds(null, makeNote(null))).toEqual([])
	})

	it('does not re-stamp updates', () => {
		const prev = makeNote('real-alice')
		expect(
			getNotesToRestamp({ puts: { [prev.id]: [prev, { ...prev, x: 1 }] }, deletes: [] }, 'real-bob')
		).toEqual([])
	})

	it('skips a note changed or deleted since the push', () => {
		const room = new TLSocketRoom<TLRecord, SessionMeta>({ schema: createTLSchema() })
		try {
			const note = makeNote('real-alice')
			restampNotes(room.storage, [note.id], 'real-bob')
			expect(room.storage.transaction((txn) => txn.get(note.id)).result).toBeUndefined()
		} finally {
			room.close()
		}
	})

	it('keeps local notes, re-stamped, when a signed-in session pushes a slurped snapshot', async () => {
		const schema = createTLSchema()
		const document = DocumentRecordType.create({
			id: TLDOCUMENT_ID,
			meta: { slurpFinished: true },
		})
		const page = PageRecordType.create({
			id: pageId,
			name: 'Page',
			index: 'a1' as TLNoteShape['index'],
		})
		const note = makeNote('browser-generated-user-id')
		const room: TLSocketRoom<TLRecord, SessionMeta> = new TLSocketRoom<TLRecord, SessionMeta>({
			schema,
			onBeforeCommit: checkFileRecords as TLOnBeforeCommit<TLRecord>,
			onCommittedChanges: ({ diff, userId }) =>
				restampNotes(room.storage, getNotesToRestamp(diff, userId), userId),
		})
		const socket: WebSocketMinimal = {
			send: vi.fn(),
			close: vi.fn(),
			readyState: 1,
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
		}
		try {
			room.handleSocketConnect({
				sessionId: 's1',
				socket,
				meta: { userId: 'real-bob', storeId: 'store' },
				userId: 'real-bob',
			})
			room.handleSocketMessage(
				's1',
				JSON.stringify({
					type: 'connect',
					connectRequestId: 'connect',
					lastServerClock: 0,
					protocolVersion: getTlsyncProtocolVersion(),
					schema: schema.serialize(),
				})
			)
			room.handleSocketMessage(
				's1',
				JSON.stringify({
					type: 'push',
					clientClock: 0,
					diff: Object.fromEntries(
						[document, page, note].map((r) => [r.id, [RecordOpType.Put, r]])
					),
				})
			)
			await Promise.resolve()
			const [storedDocument, storedNote] = room.storage.transaction((txn) => [
				txn.get(document.id),
				txn.get(note.id),
			]).result
			expect(storedDocument).toEqual(document)
			expect(storedNote).toEqual({
				...note,
				props: { ...note.props, textLastEditedBy: 'real-bob' },
			})
		} finally {
			room.close()
		}
	})

	it('allows updates that do not touch attribution, from any user', () => {
		const prev = makeNote('real-alice')
		const next = { ...prev, x: 100 }
		expect(updateNote('real-bob', prev, next)).toBeNull()
		expect(updateNote(null, prev, next)).toBeNull()
	})

	it('allows changing attribution to the user, or clearing it', () => {
		const prev = makeNote('real-alice')
		const set = (by: string | null) => ({ ...prev, props: { ...prev.props, textLastEditedBy: by } })
		expect(updateNote('real-bob', prev, set('real-bob'))).toBeNull()
		expect(updateNote('real-bob', prev, set(null))).toBeNull()
		expect(updateNote(null, prev, set(null))).toBeNull()
	})

	it('rejects changing attribution to someone else', () => {
		const prev = makeNote('real-bob')
		const next = { ...prev, props: { ...prev.props, textLastEditedBy: 'real-alice' } }
		expect(updateNote('real-bob', prev, next)).not.toBeNull()
		const anon = makeNote(null)
		expect(
			updateNote(null, anon, { ...anon, props: { ...anon.props, textLastEditedBy: 'real-alice' } })
		).not.toBeNull()
	})

	it('rejects smuggling attribution in via a shape-type change', () => {
		const prev = makeGeo()
		expect(updateNote('real-bob', prev, { ...makeNote('real-alice'), id: prev.id })).not.toBeNull()
	})

	it('ignores non-note shapes', () => {
		const prev = makeGeo()
		expect(updateNote(null, prev, { ...prev, x: 50 })).toBeNull()
	})
})
