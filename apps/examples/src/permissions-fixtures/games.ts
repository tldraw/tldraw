import {
	IndexKey,
	Editor,
	RecordsDiff,
	TLDOCUMENT_ID,
	TLDocument,
	TLPageId,
	TLRecord,
	TLRecordReader,
	TLShape,
} from 'tldraw'
import { LocalRoom } from './local-room'

/** The page that a new `TLSocketRoom` starts with. */
export const ROOM_PAGE_ID = 'page:page' as TLPageId

/**
 * A server write, such as setting up a board or starting a round. It goes straight into the room's
 * storage, so it skips `onBeforeCommit`: the diff check only judges what clients push. Connected
 * clients get the change like any other.
 */
export function serverWrite(
	room: LocalRoom,
	write: (store: {
		get(id: string): TLRecord | undefined
		getAll(): TLRecord[]
		put(record: TLRecord): void
		delete(record: TLRecord): void
	}) => void
) {
	room.room.storage.transaction((txn) => {
		write({
			get: (id) => txn.get(id),
			getAll: () => [...txn.values()],
			put: (record) => txn.set(record.id, record),
			delete: (record) => txn.delete(record.id),
		})
	})
}

/** A full shape record, for {@link serverWrite}. */
export function serverShape<S extends TLShape>(
	shape: Pick<S, 'id' | 'type' | 'x' | 'y' | 'props'> & Partial<Pick<S, 'isLocked' | 'meta'>>,
	index: IndexKey
): TLShape {
	return {
		typeName: 'shape',
		parentId: ROOM_PAGE_ID,
		rotation: 0,
		opacity: 1,
		isLocked: false,
		meta: {},
		index,
		...shape,
	} as TLShape
}

/**
 * The games keep their state, such as whose turn it is, in the document record's meta. The room's
 * diff check can read it with `before.get` and `after.get`, and the editor can read it reactively
 * with `editor.getDocumentSettings()`. React state would be invisible to the room.
 */
export function getGameState<T extends object>(records: TLRecordReader<TLRecord>) {
	const doc = records.get(TLDOCUMENT_ID) as TLDocument | undefined
	return (doc?.meta ?? {}) as Partial<T>
}

/** Every record that the diff touches, with the version before and after the change. */
export function changesOf(diff: RecordsDiff<TLRecord>) {
	return [
		...Object.values(diff.added).map((to) => ({ op: 'added' as const, from: undefined, to })),
		...Object.values(diff.updated).map(([from, to]) => ({ op: 'updated' as const, from, to })),
		...Object.values(diff.removed).map((from) => ({ op: 'removed' as const, from, to: undefined })),
	]
}

/** The editor's own store as a reader, so rules written for the room's `before` work in the editor too. */
export function editorReader(editor: Editor): TLRecordReader<TLRecord> {
	return { get: (id) => editor.store.get(id as TLRecord['id']) }
}
