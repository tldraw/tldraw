// This module is part of the headless core. It must not import React or touch the DOM.
import type { CustomRecordInfo } from '@tldraw/tlschema'
import { mergeArraysAndReplaceDefaults } from '@tldraw/utils'
import type { TLAnyBindingUtilConstructor } from '../config/defaultBindings'
import type { TLAnyShapeUtilConstructor } from '../config/defaultShapes'
import type { TLStateNodeConstructor } from '../editor/tools/StateNode'
import type { TLPlugin } from './plugin'

/**
 * The shape utils, binding utils and tools that an editor gets from its plugins and its options,
 * and the other record types that its plugins declare.
 *
 * @internal
 */
export interface TLEditorRecords {
	shapeUtils: readonly TLAnyShapeUtilConstructor[]
	bindingUtils: readonly TLAnyBindingUtilConstructor[]
	tools: readonly TLStateNodeConstructor[]
	records: Readonly<Record<string, CustomRecordInfo>>
}

/**
 * Combine the records that plugins declare with the records that the editor options give. An
 * option replaces a plugin record of the same shape type, binding type or tool id, so
 * `shapeUtils: [MyGeoShapeUtil]` replaces the geo shape util of the geo plugin and keeps its tool.
 * Plugin records come first, in plugin order, then the options. Two plugins that declare the same
 * type or id throw.
 *
 * @internal
 */
export function resolvePluginRecords(
	plugins: readonly TLPlugin[],
	options: Partial<Omit<TLEditorRecords, 'records'>>
): TLEditorRecords {
	return {
		shapeUtils: mergeArraysAndReplaceDefaults(
			'type',
			options.shapeUtils ?? [],
			uniquePluginRecords(plugins, 'shapeUtils', 'type', 'Shape type')
		),
		bindingUtils: mergeArraysAndReplaceDefaults(
			'type',
			options.bindingUtils ?? [],
			uniquePluginRecords(plugins, 'bindingUtils', 'type', 'Binding type')
		),
		tools: mergeArraysAndReplaceDefaults(
			'id',
			options.tools ?? [],
			uniquePluginRecords(plugins, 'tools', 'id', 'Tool id')
		),
		records: uniquePluginRecordTypes(plugins),
	}
}

function uniquePluginRecordTypes(plugins: readonly TLPlugin[]) {
	const owners = new Map<string, string>()
	const records: Record<string, CustomRecordInfo> = {}
	for (const plugin of plugins) {
		for (const [typeName, info] of Object.entries(plugin.records ?? {})) {
			const owner = owners.get(typeName)
			if (owner !== undefined) {
				throw Error(
					`Record type "${typeName}" is declared by both plugin "${owner}" and plugin "${plugin.id}"`
				)
			}
			owners.set(typeName, plugin.id)
			records[typeName] = info
		}
	}
	return records
}

/**
 * Throw if the store's schema lacks a record type that a plugin declares. An app that passes its own
 * store must build the schema from the same plugins, or records of that type would fail to load.
 *
 * @internal
 */
export function assertStoreHasPluginRecords(
	schema: { types: Record<string, unknown> },
	plugins: readonly TLPlugin[]
) {
	for (const plugin of plugins) {
		for (const typeName of Object.keys(plugin.records ?? {})) {
			if (!schema.types[typeName]) {
				throw Error(
					`Plugin "${plugin.id}" declares the record type "${typeName}", but the store's schema does not have it. Build the store's schema with createTLSchemaFromPlugins(plugins).`
				)
			}
		}
	}
}

// An option replaces every plugin record of its type, so a conflict between two plugins must be
// caught here: after the merge, an option would hide it.
function uniquePluginRecords<K extends 'shapeUtils' | 'bindingUtils' | 'tools'>(
	plugins: readonly TLPlugin[],
	kind: K,
	key: 'type' | 'id',
	label: string
): NonNullable<TLPlugin[K]>[number][] {
	const owners = new Map<string, string>()
	const records: NonNullable<TLPlugin[K]>[number][] = []
	for (const plugin of plugins) {
		for (const record of plugin[kind] ?? []) {
			const name = (record as unknown as Record<string, string>)[key]
			const owner = owners.get(name)
			if (owner !== undefined) {
				throw Error(
					`${label} "${name}" is declared by both plugin "${owner}" and plugin "${plugin.id}"`
				)
			}
			owners.set(name, plugin.id)
			records.push(record)
		}
	}
	return records
}
