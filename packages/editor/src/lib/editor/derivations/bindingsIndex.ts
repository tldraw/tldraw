import { Computed, RESET_VALUE, computed, isUninitialized } from '@tldraw/state'
import { TLBinding, TLShapeId } from '@tldraw/tlschema'
import { objectMapValues } from '@tldraw/utils'
import type { Editor } from '../Editor'

type TLBindingsIndex = Map<TLShapeId, TLBinding[]>

function addBinding(index: TLBindingsIndex, binding: TLBinding, previous?: TLBindingsIndex) {
	function append(id: TLShapeId) {
		const bindings = index.get(id)
		if (!bindings) {
			index.set(id, [binding])
		} else if (bindings === previous?.get(id)) {
			// Cached lookups rely on unchanged shapes keeping the same array.
			index.set(id, [...bindings, binding])
		} else {
			bindings.push(binding)
		}
	}

	append(binding.fromId)
	if (binding.toId !== binding.fromId) append(binding.toId)
}

function removeBinding(index: TLBindingsIndex, binding: TLBinding) {
	function remove(id: TLShapeId) {
		const remaining = index.get(id)?.filter((b) => b.id !== binding.id)
		if (remaining?.length) index.set(id, remaining)
		else index.delete(id)
	}

	remove(binding.fromId)
	if (binding.toId !== binding.fromId) remove(binding.toId)
}

export function bindingsIndex(editor: Editor): Computed<TLBindingsIndex> {
	const history = editor.store.query.filterHistory('binding')
	const bindings = editor.store.query.records('binding')

	return computed<TLBindingsIndex>('bindingsIndex', (previous, lastComputedEpoch) => {
		const diffs = history.getDiffSince(lastComputedEpoch)
		if (isUninitialized(previous) || diffs === RESET_VALUE) {
			const index: TLBindingsIndex = new Map()
			for (const binding of bindings.get()) addBinding(index, binding)
			return index
		}

		if (!diffs.length) return previous
		const index = new Map(previous)
		for (const changes of diffs) {
			for (const binding of objectMapValues(changes.added)) {
				addBinding(index, binding, previous)
			}
			for (const [before, after] of objectMapValues(changes.updated)) {
				removeBinding(index, before)
				addBinding(index, after, previous)
			}
			for (const binding of objectMapValues(changes.removed)) {
				removeBinding(index, binding)
			}
		}
		return index
	})
}
