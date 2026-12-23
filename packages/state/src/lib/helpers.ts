import type { _Computed } from './Computed'
import { GLOBAL_START_EPOCH } from './constants'
import type { _EffectScheduler } from './EffectScheduler'
import { Child, Signal } from './types'

function isChild(x: any): x is Child {
	return x && typeof x === 'object' && 'parents' in x
}

export interface ListenerGroup {
	effects: _EffectScheduler[]
	checked: { epoch: number }
}

export type ListenerGroups = (Child | ListenerGroup)[]

function isCurrentOnOnlyParent(child: Child, parent: Signal<any>) {
	return (
		child.parents.length === 1 &&
		child.parents[0] === parent &&
		getParentEpoch(child, 0) === parent.lastChangedEpoch
	)
}

function independentEffect(parent: Signal<any>, child: Child): _EffectScheduler | undefined {
	if (!isCurrentOnOnlyParent(child, parent)) return
	if (!('__isEffectScheduler' in child)) {
		const derived = child as _Computed
		const listener = derived.children.getOnly()
		if (!listener || !isCurrentOnOnlyParent(listener, derived)) return
		child = listener
	}
	if (!('__isEffectScheduler' in child)) return
	const effect = child as _EffectScheduler
	return effect._scheduleEffect ? undefined : effect
}

// Only a synchronous listener reached by one path can share another listener's
// equality check. Keep each group in traversal order among all other children.
export function groupListeners(parent: _Computed, hadFullPass: boolean): ListenerGroups | null {
	// Wait for one ordinary pass over the same edges before indexing them.
	if (!hadFullPass || parent.listenerGroups === undefined) {
		parent.listenerGroups = 'visited'
		return null
	}
	if (parent.listenerGroups !== 'visited') return parent.listenerGroups
	const groups: ListenerGroups = []
	let run: ListenerGroup | undefined
	for (const child of parent.children) {
		const effect = independentEffect(parent, child)
		if (effect) {
			if (!run) {
				run = { effects: [], checked: { epoch: GLOBAL_START_EPOCH } }
				groups.push(run)
			}
			run.effects.push(effect)
		} else {
			run = undefined
			groups.push(child)
		}
	}
	if (groups.length * 2 >= parent.children.size()) {
		parent.listenerGroups = null
		return null
	}
	// Derivations and effects receive the previous check epoch on their next run.
	// Share only the epoch so a detached listener can't retain its siblings.
	for (const group of groups) {
		if (!('effects' in group)) continue
		for (const effect of group.effects) {
			effect.sharedCheck = group.checked
			const derived = effect.parents[0] as _Computed
			if (derived !== parent) derived.sharedCheck = group.checked
		}
	}
	parent.listenerGroups = groups
	return groups
}

function invalidateGroups(parent: Signal<any>) {
	if (!isChild(parent)) return
	if ('listenerGroups' in parent) parent.listenerGroups = undefined
	if (parent.parents.length === 1) {
		const grandparent = parent.parents[0]
		if ('listenerGroups' in grandparent) grandparent.listenerGroups = undefined
	}
}

/** @internal */
export function getParentEpoch(child: Child, index: number) {
	const epochs = child.parentEpochs
	return typeof epochs === 'number' ? epochs : epochs[index]
}

/**
 * Whether any of the child's parents changed since the child last recorded their epochs. O(parents);
 * returns at the first changed parent, so parents after it are not brought up to date.
 *
 * @internal
 */
export function haveParentsChanged(child: Child): boolean {
	for (let i = 0, n = child.parents.length; i < n; i++) {
		const parent = child.parents[i]
		// Bring the parent up to date first: a computed parent's `lastChangedEpoch` only moves when
		// it is re-derived.
		parent.__unsafe__getWithoutCapture(true)

		// Refreshing a parent can run the child again and replace its recorded epochs.
		if (parent.lastChangedEpoch !== getParentEpoch(child, i)) {
			return true
		}
	}

	return false
}

/**
 * Removes `child` from `parent.children`. A computed parent that loses its last child stops
 * listening itself, recursively, so a signal's `children` set is empty whenever nothing downstream
 * is actively listening.
 *
 * @internal
 */
export function detach(parent: Signal<any>, child: Child) {
	if (!parent.children.remove(child)) {
		return
	}
	invalidateGroups(parent)

	if (parent.children.isEmpty && isChild(parent)) {
		for (let i = 0, n = parent.parents.length; i < n; i++) {
			detach(parent.parents[i], parent)
		}
	}
}

/**
 * A computed must be up to date when it starts listening. Its traversal epoch
 * cannot account for parent changes that happened before it was attached.
 *
 * @internal
 */
export function attach(parent: Signal<any>, child: Child) {
	// Capturing a second parent breaks the single path from the first.
	if (child.parents.length === 1 && child.parents[0] !== parent) invalidateGroups(child.parents[0])
	if (!parent.children.add(child)) {
		return
	}
	invalidateGroups(parent)

	if (isChild(parent) && parent.children.size() === 1) {
		for (let i = 0, n = parent.parents.length; i < n; i++) {
			attach(parent.parents[i], parent)
		}
	}
}

/**
 * The default equality used for change detection: `===`, then `Object.is` (so `NaN` equals
 * `NaN`; `0` and `-0` are already equal by `===`), then the old value's own `.equals(b)` method
 * if it has one. Only the old value's `equals` is consulted.
 *
 * @internal
 */
export function equals(a: any, b: any): boolean {
	return (
		a === b || Object.is(a, b) || Boolean(a && b && typeof a.equals === 'function' && a.equals(b))
	)
}

/**
 * Creates or retrieves a singleton instance using a global symbol registry.
 * This ensures that the same instance is shared across all code that uses
 * the same key, even across different module boundaries.
 *
 * The singleton is stored on `globalThis` using a symbol created with
 * `Symbol.for()`, which ensures global uniqueness across realms.
 *
 * @param key - A unique string identifier for the singleton
 * @param init - A function that creates the initial value if it doesn't exist
 * @returns The singleton instance
 * @example
 * ```ts
 * // Create a singleton logger
 * const logger = singleton('logger', () => new Logger())
 *
 * // Elsewhere in the codebase, get the same logger instance
 * const sameLogger = singleton('logger', () => new Logger())
 * // logger === sameLogger
 * ```
 * @internal
 */
export function singleton<T>(key: string, init: () => T): T {
	const symbol = Symbol.for(`com.tldraw.state/${key}`)
	const global = globalThis as any
	global[symbol] ??= init()
	return global[symbol]
}

/**
 * @public
 */
export const EMPTY_ARRAY: [] = singleton('empty_array', () => Object.freeze([]) as any)
