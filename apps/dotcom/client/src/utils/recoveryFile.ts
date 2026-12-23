import { commentSchemaRecords, TldrawFile, TLStoreSnapshot } from 'tldraw'

export function isCommentRecord(record: { typeName: string }) {
	return Object.hasOwn(commentSchemaRecords, record.typeName)
}

export function recoveryFile(snapshot: TLStoreSnapshot, kind: 'drawing' | 'comments') {
	const records = Object.values(snapshot.store)
	// The .tldr importer accepts board libraries but rejects comment records.
	if (kind === 'comments') {
		return new File([JSON.stringify(records.filter(isCommentRecord), null, 2)], 'comments.json', {
			type: 'application/json',
		})
	}
	const drawing: TldrawFile = {
		tldrawFileFormatVersion: 1,
		schema: snapshot.schema,
		records: records.filter((record) => !isCommentRecord(record)),
	}
	return new File([JSON.stringify(drawing)], 'local-drawing.tldr', { type: 'application/json' })
}
