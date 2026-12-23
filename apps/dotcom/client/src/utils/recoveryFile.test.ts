import {
	AssetRecordType,
	createTLStore,
	createTLSchema,
	createCommentThread,
	parseTldrawJsonFile,
	PageRecordType,
	TLRecord,
} from 'tldraw'
import { expect, it } from 'vitest'
import { fileDocumentRecords, fileSchemaRecords } from './fileSchemaRecords'
import { recoveryFile } from './recoveryFile'

it('reopens the local drawing with the file importer and saves comments separately', async () => {
	const store = createTLStore({ schema: createTLSchema({ records: fileSchemaRecords }) })
	store.ensureStoreIsUsable()
	const page = store.get(PageRecordType.createId('page'))!
	const thread = createCommentThread({
		pageId: page.id,
		createdBy: 'user:author',
		anchor: { type: 'page' },
	})
	const image = AssetRecordType.create({
		id: AssetRecordType.createId('image'),
		type: 'image',
		props: {
			w: 1,
			h: 1,
			name: 'Example',
			isAnimated: false,
			mimeType: 'image/png',
			src: 'https://example.com/image.png',
		},
	})
	store.put([
		image,
		{ ...page, name: 'My local edit', meta: { cover: image.id } },
		thread as unknown as TLRecord,
	])
	const snapshot = store.getStoreSnapshot()
	const file = recoveryFile(snapshot, 'drawing')
	const json = await file.text()
	expect(json).not.toContain(thread.id)
	const result = parseTldrawJsonFile({
		json,
		schema: createTLSchema({ records: fileDocumentRecords }),
	})
	if (!result.ok) throw new Error(result.error.type)
	expect(result.value.get(image.id)).toEqual(image)
	expect(result.value.get(page.id)?.name).toBe('My local edit')
	expect(JSON.parse(await recoveryFile(snapshot, 'comments').text())).toEqual([thread])
	store.dispose()
	result.value.dispose()
})
