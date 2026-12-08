import { FileRole, onBeforeCommit } from '@tldraw/dotcom-shared'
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
	TLPageId,
	TLRecord,
	createComment,
	createCommentThread,
	createTLSchema,
	toRichText,
} from '@tldraw/tlschema'
import { IndexKey } from '@tldraw/utils'
import { describe, expect, it, vi } from 'vitest'
import { SessionMeta, authorizeFileRecord, getRoleForUser } from './authorizeFileRecord'

const meta = (userId: string | null, role?: FileRole | null): SessionMeta => ({
	storeId: 'store',
	userId,
	role,
})

describe('getRoleForUser', () => {
	const sessions = (...metas: SessionMeta[]) => metas.map((meta) => ({ meta }))

	it("finds the role on the user's session", () => {
		const all = sessions(meta('a', 'editor'), meta('b', 'viewer'), meta(null, 'viewer'))
		expect(getRoleForUser(all, 'a')).toBe('editor')
		expect(getRoleForUser(all, 'b')).toBe('viewer')
		expect(getRoleForUser(all, null)).toBe('viewer')
	})

	it('takes the weakest when sessions disagree', () => {
		expect(getRoleForUser(sessions(meta('a', 'editor'), meta('a', 'viewer')), 'a')).toBe('viewer')
		expect(getRoleForUser(sessions(meta('a'), meta('a', 'viewer')), 'a')).toBe('viewer')
		const mixed = sessions(meta('a', 'editor'), meta('a', 'commenter'), meta('a', 'viewer'))
		expect(getRoleForUser(mixed, 'a')).toBe('viewer')
		expect(getRoleForUser(mixed.slice(0, 2), 'a')).toBe('commenter')
	})

	it('is null when no session has a role', () => {
		expect(getRoleForUser(sessions(meta('a')), 'a')).toBe(null)
		expect(getRoleForUser(sessions(meta('a', 'editor')), 'b')).toBe(null)
	})
})

describe('comments by role', () => {
	const pageId = 'page:test' as TLPageId
	const thread = createCommentThread({ pageId, anchor: { type: 'page' }, createdBy: 'a' })
	const next = createComment({ threadId: thread.id, pageId, authorId: 'a', body: toRichText('hi') })
	const create = (isReadonly: boolean, role?: FileRole) =>
		authorizeFileRecord.comment!({
			session: { sessionId: 's', isReadonly, meta: meta('a', role) },
			type: 'create',
			prev: null,
			next,
		})

	it('judges a session with a role by the role, not by read-only', () => {
		expect(create(false, 'viewer')).toBeNull()
		expect(create(true, 'editor')).not.toBeNull()
	})

	it('judges a session with no role by read-only', () => {
		expect(create(true)).toBeNull()
		expect(create(false)).not.toBeNull()
	})
})

describe('a file room', () => {
	const schema = createTLSchema()
	const pageId = 'page:test' as TLPageId
	const document = DocumentRecordType.create({ id: TLDOCUMENT_ID })
	const page = PageRecordType.create({ id: pageId, name: 'Page', index: 'a1' as IndexKey })
	const other = PageRecordType.create({
		id: 'page:other' as TLPageId,
		name: 'Other',
		index: 'a2' as IndexKey,
	})

	// Wired as TLFileDurableObject wires it.
	function makeRoom() {
		const room: TLSocketRoom<TLRecord, SessionMeta> = new TLSocketRoom<TLRecord, SessionMeta>({
			schema,
			authorizeRecord: authorizeFileRecord,
			onBeforeCommit: ({ diff, userId }) =>
				onBeforeCommit({ diff, userId, role: getRoleForUser(room.getSessions(), userId) }),
		})
		return room
	}

	function join(room: TLSocketRoom<TLRecord, SessionMeta>, sessionId: string, m: SessionMeta) {
		const socket: WebSocketMinimal = {
			send: vi.fn(),
			close: vi.fn(),
			readyState: 1,
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
		}
		// Role sessions connect writable, as in onRequest.
		room.handleSocketConnect({ sessionId, socket, meta: m, userId: m.userId, isReadonly: false })
		room.handleSocketMessage(
			sessionId,
			JSON.stringify({
				type: 'connect',
				connectRequestId: 'connect',
				lastServerClock: 0,
				protocolVersion: getTlsyncProtocolVersion(),
				schema: schema.serialize(),
			})
		)
	}

	function push(room: TLSocketRoom<TLRecord, SessionMeta>, sessionId: string, records: TLRecord[]) {
		room.handleSocketMessage(
			sessionId,
			JSON.stringify({
				type: 'push',
				clientClock: 0,
				diff: Object.fromEntries(records.map((r) => [r.id, [RecordOpType.Put, r]])),
			})
		)
	}

	const stored = (room: TLSocketRoom<TLRecord, SessionMeta>, id: string) =>
		room.storage.transaction((txn) => txn.get(id)).result

	it("stores an editor's canvas push and drops a viewer's and a commenter's", () => {
		const room = makeRoom()
		try {
			join(room, 'editor', meta('a', 'editor'))
			join(room, 'viewer', meta('b', 'viewer'))
			join(room, 'guest', meta(null, 'viewer'))
			join(room, 'commenter', meta('c', 'commenter'))

			push(room, 'editor', [document, page])
			expect(stored(room, page.id)).toEqual(page)

			push(room, 'viewer', [other])
			push(room, 'guest', [other])
			push(room, 'commenter', [other])
			expect(stored(room, other.id)).toBeUndefined()

			push(room, 'editor', [other])
			expect(stored(room, other.id)).toEqual(other)
		} finally {
			room.close()
		}
	})
})
