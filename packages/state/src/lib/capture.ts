import { attach, detach, singleton } from './helpers'
import { isComputed } from './isComputed'
import type { Child, Signal } from './types'

// Scan short prefixes directly before spending an allocation on a membership index.
const LINEAR_SEARCH_LIMIT = 8

class CaptureStackFrame {
	offset = 0

	duplicate?: Signal<any>
	displaced?: Signal<any>[]
	seen?: Set<Signal<any>>

	constructor(
		public readonly below: CaptureStackFrame | null,
		public readonly child: Child
	) {}
}

const inst = singleton('capture', () => ({ stack: null as null | CaptureStackFrame }))

/**
 * Executes the given function without capturing any parents in the current capture context.
 *
 * This is mainly useful if you want to run an effect only when certain signals change while also
 * dereferencing other signals which should not cause the effect to rerun on their own.
 *
 * @example
 * ```ts
 * const name = atom('name', 'Sam')
 * const time = atom('time', Date.now())
 *
 * setInterval(() => {
 *   time.set(Date.now())
 * })
 *
 * react('log name changes', () => {
 * 	 print(name.get(), 'was changed at', unsafe__withoutCapture(() => time.get()))
 * })
 *
 * ```
 *
 * @public
 */
export function unsafe__withoutCapture<T>(fn: () => T): T {
	const oldStack = inst.stack
	inst.stack = null
	try {
		return fn()
	} finally {
		inst.stack = oldStack
	}
}

/**
 * Begins capturing parent signal dependencies for the given child signal.
 *
 * This function initiates a capture session where any signal accessed via `.get()`
 * will be automatically registered as a dependency of the child signal. The previous
 * parent order stays available until reads diverge.
 *
 * @param child - The child signal (computed or effect) that will capture dependencies
 *
 * @example
 * ```ts
 * const effect = createEffect('myEffect', () => { /* ... *\/ })
 * startCapturingParents(effect)
 * // Now any signal.get() calls will be captured as dependencies
 * ```
 *
 * @internal
 */
export function startCapturingParents(child: Child) {
	inst.stack = new CaptureStackFrame(inst.stack, child)
	if (child.__debug_ancestor_epochs__) {
		const previousAncestorEpochs = child.__debug_ancestor_epochs__
		child.__debug_ancestor_epochs__ = null
		for (const p of child.parents) {
			p.__unsafe__getWithoutCapture(true)
		}
		logChangedAncestors(child, previousAncestorEpochs)
	}
}

/**
 * Completes the parent dependency capture session and finalizes the dependency graph.
 *
 * This function cleans up the capture session by removing dependencies that are no
 * longer needed, detaching signals that should no longer be parents, and updating
 * the dependency arrays to reflect the current set of captured parents. It must be
 * called after `startCapturingParents` to complete the capture cycle.
 *
 * @example
 * ```ts
 * startCapturingParents(effect)
 * // ... signal.get() calls happen here ...
 * stopCapturingParents() // Finalizes the dependency graph
 * ```
 *
 * @internal
 */
export function stopCapturingParents() {
	const frame = inst.stack!
	inst.stack = frame.below
	const { child, offset, displaced } = frame
	const { parents } = child

	// Until a slot is overwritten, the captured prefix and the unused suffix
	// are disjoint. After a reorder either list can contain a retained parent.
	if (offset < parents.length) {
		for (let i = offset; i < parents.length; i++) {
			if (!displaced || !hasCaptured(frame, parents[i])) detach(parents[i], child)
		}
		parents.length = offset
		child.parentEpochs.length = offset
	}
	if (displaced) {
		// A stop during capture only saw the current slots. A displaced
		// parent may still hold the child even if it was read again later.
		const active = child.isActivelyListening
		for (const parent of displaced) {
			if (!active || !hasCaptured(frame, parent)) detach(parent, child)
		}
	}

	if (child.__debug_ancestor_epochs__) {
		captureAncestorEpochs(child, child.__debug_ancestor_epochs__)
	}
}

function hasCaptured(frame: CaptureStackFrame, parent: Signal<any>): boolean {
	if (frame.seen) return frame.seen.has(parent)
	for (let i = 0; i < frame.offset; i++) {
		if (frame.child.parents[i] === parent) return true
	}
	return false
}

// Called only when the next slot cannot be reused. Once we have an index,
// record new reads here too, so each lookup needs a single Set operation.
function isDuplicate(frame: CaptureStackFrame, parent: Signal<any>) {
	const { parents } = frame.child
	const { offset } = frame
	if (frame.duplicate === parent || (offset > 0 && parents[offset - 1] === parent)) return true

	if (!frame.seen) {
		// A loop may read the same signal between distinct inputs. Once found,
		// it stays in the captured prefix for the lifetime of this frame.
		// Allow one wide scan. A miss builds the index immediately. After a hit,
		// the next unfamiliar read builds it without another wide scan.
		if ((offset < LINEAR_SEARCH_LIMIT || !frame.duplicate) && hasCaptured(frame, parent)) {
			frame.duplicate = parent
			return true
		}
		if (offset < LINEAR_SEARCH_LIMIT) return false
		frame.seen = new Set(parents.slice(0, offset))
	}

	const size = frame.seen.size
	frame.seen.add(parent)
	return frame.seen.size === size
}

/**
 * Record a dependency after bringing the parent up to date. Until we overwrite
 * a slot, a match proves this is the first read of that parent in this frame.
 * A live child already has the reverse edge unless it is partway through attach.
 *
 * @internal
 */
export function maybeCaptureParent(parent: Signal<any>) {
	const frame = inst.stack
	if (!frame) return
	const { child, offset } = frame
	const previous = child.parents[offset]

	if (previous === parent && !frame.displaced && !child.isAttaching) {
		frame.seen?.add(parent)
	} else {
		if (isDuplicate(frame, parent)) return
		if (child.isActivelyListening) attach(parent, child)
		if (previous !== parent) {
			if (previous) (frame.displaced ??= []).push(previous)
			child.parents[offset] = parent
		}
	}
	child.parentEpochs[offset] = parent.lastChangedEpoch
	frame.offset++
}

/**
 * A debugging tool that tells you why a computed signal or effect is running.
 * Call in the body of a computed signal or effect function. Nothing is logged for the run that
 * calls it; from the next run on, each run logs the ancestors that changed.
 *
 * @example
 * ```ts
 * const name = atom('name', 'Bob')
 * react('greeting', () => {
 * 	whyAmIRunning()
 *	print('Hello', name.get())
 * })
 *
 * name.set('Alice')
 *
 * // Effect(greeting) is executing because:
 * //  ↳ Atom(name) changed
 * ```
 *
 * @public
 */
export function whyAmIRunning() {
	const child = inst.stack?.child
	if (!child) {
		throw new Error('whyAmIRunning() called outside of a reactive context')
	}
	child.__debug_ancestor_epochs__ = new Map()
}

function captureAncestorEpochs(child: Child, ancestorEpochs: Map<Signal<any>, number>) {
	for (let i = 0; i < child.parents.length; i++) {
		const parent = child.parents[i]
		ancestorEpochs.set(parent, child.parentEpochs[i])
		if (isComputed(parent)) {
			captureAncestorEpochs(parent as any, ancestorEpochs)
		}
	}
}

type ChangeTree = { [signalName: string]: ChangeTree } | null
function collectChangedAncestors(
	child: Child,
	ancestorEpochs: Map<Signal<any>, number>
): NonNullable<ChangeTree> {
	const changeTree: ChangeTree = {}
	for (let i = 0; i < child.parents.length; i++) {
		const parent = child.parents[i]
		if (!ancestorEpochs.has(parent)) {
			continue
		}
		if (parent.lastChangedEpoch !== ancestorEpochs.get(parent)) {
			if (isComputed(parent)) {
				changeTree[parent.name] = collectChangedAncestors(parent as any, ancestorEpochs)
			} else {
				changeTree[parent.name] = null
			}
		}
	}
	return changeTree
}

function logChangedAncestors(child: Child, ancestorEpochs: Map<Signal<any>, number>) {
	const changeTree = collectChangedAncestors(child, ancestorEpochs)
	if (Object.keys(changeTree).length === 0) {
		// eslint-disable-next-line no-console
		console.log(`Effect(${child.name}) was executed manually.`)
		return
	}

	let str = isComputed(child)
		? `Computed(${child.name}) is recomputing because:`
		: `Effect(${child.name}) is executing because:`

	function logParent(tree: NonNullable<ChangeTree>, indent: number) {
		const indentStr = '\n' + ' '.repeat(indent) + '↳ '
		for (const [name, val] of Object.entries(tree)) {
			if (val) {
				str += `${indentStr}Computed(${name}) changed`
				logParent(val, indent + 2)
			} else {
				str += `${indentStr}Atom(${name}) changed`
			}
		}
	}

	logParent(changeTree, 1)

	// eslint-disable-next-line no-console
	console.log(str)
}
