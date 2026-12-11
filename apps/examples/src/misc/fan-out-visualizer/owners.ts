import type { TLShapeId } from 'tldraw'

// Debugging only: this reads React's internal fiber tree, which has no stable API.
//
// Many per-shape effects depend only on global state (`editor.inputs.getIsDragging()`), so their
// dependencies say nothing about which shape they belong to. Their React component does: walk
// each shape's component subtree and collect the effects and signals its hooks hold.
// `useStateTracking` keeps its scheduler in a `useMemo`, `useQuickReactor` and `useReactor` in a
// ref, and `useValue` keeps the computed its effect reads.

interface Fiber {
	return: Fiber | null
	child: Fiber | null
	sibling: Fiber | null
	memoizedProps: any
	memoizedState: any
	type: any
}

const isReactive = (v: any) =>
	v !== null && typeof v === 'object' && ('__isEffectScheduler' in v || 'lastChangedEpoch' in v)

function collect(value: any, out: (v: object) => void, depth = 0) {
	if (value === null || typeof value !== 'object' || depth > 2) return
	if (isReactive(value)) return out(value)
	if (Array.isArray(value)) {
		for (const item of value) collect(item, out, depth + 1)
		return
	}
	// A ref, or the object `useValue` memoizes.
	if ('current' in value) collect(value.current, out, depth + 1)
	if ('$val' in value) collect(value.$val, out, depth + 1)
}

function fiberOf(el: Element): Fiber | null {
	for (const key in el) if (key.startsWith('__reactFiber$')) return (el as any)[key]
	return null
}

/** Maps effects and signals held by each shape's components to that shape. */
export function scanShapeOwners(container: Element): WeakMap<object, TLShapeId> {
	const owners = new WeakMap<object, TLShapeId>()
	for (const el of container.querySelectorAll('[data-shape-id]')) {
		const id = el.getAttribute('data-shape-id') as TLShapeId
		let root = fiberOf(el)
		while (root && root.memoizedProps?.id !== id) root = root.return
		if (!root) continue
		const stack: Fiber[] = [root]
		while (stack.length) {
			const fiber = stack.pop()!
			if (typeof fiber.type === 'function' || typeof fiber.type === 'object') {
				// For components, `memoizedState` is the hook list.
				for (let hook = fiber.memoizedState; hook && typeof hook === 'object'; hook = hook.next) {
					collect(hook.memoizedState, (v) => owners.set(v, id))
				}
			}
			if (fiber.child) stack.push(fiber.child)
			if (fiber !== root && fiber.sibling) stack.push(fiber.sibling)
		}
	}
	return owners
}
