import { T } from '@tldraw/validate'
import { createTLStore } from '../config/createTLStore'
import { approximateTextMeasurementPlugin } from './builtin/textMeasurement'
import { createCorePlugins } from './corePlugins'
import { createEditor, createTLSchemaFromPlugins } from './createEditor'
import { definePlugin } from './plugin'

const noteRecord = {
	scope: 'document' as const,
	validator: T.object({ id: T.string, typeName: T.literal('sticky'), text: T.string }),
}
const stickyPlugin = definePlugin({ id: 'sticky', records: { sticky: noteRecord } })
const basePlugins = () => [...createCorePlugins(), approximateTextMeasurementPlugin()]

describe('plugin records', () => {
	it('adds the record types that plugins declare to the store that the editor creates', () => {
		const editor = createEditor({ plugins: [...basePlugins(), stickyPlugin] })
		expect((editor.store.schema.types as Record<string, unknown>).sticky).toBeDefined()
		editor.store.put([{ id: 'sticky:a', typeName: 'sticky', text: 'hi' } as any])
		expect(editor.store.get('sticky:a' as any)).toMatchObject({ text: 'hi' })
		editor.dispose()
	})

	it('builds the same schema for a store that the app creates', () => {
		const plugins = [...basePlugins(), stickyPlugin]
		const store = createTLStore({ schema: createTLSchemaFromPlugins(plugins) })
		const editor = createEditor({ plugins, store })
		expect((editor.store.schema.types as Record<string, unknown>).sticky).toBeDefined()
		editor.dispose()
	})

	it('throws when a store that the app passes lacks a plugin record type', () => {
		const store = createTLStore({})
		expect(() => createEditor({ plugins: [...basePlugins(), stickyPlugin], store })).toThrow(
			'Plugin "sticky" declares the record type "sticky", but the store\'s schema does not have it'
		)
	})

	it('throws when two plugins declare the same record type', () => {
		const other = definePlugin({ id: 'other', records: { sticky: noteRecord } })
		expect(() => createTLSchemaFromPlugins([stickyPlugin, other])).toThrow(
			'Record type "sticky" is declared by both plugin "sticky" and plugin "other"'
		)
	})
})
