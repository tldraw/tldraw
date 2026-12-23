/**
 * The number of items an ArraySet holds in array mode before switching to a Set.
 * Exported only for tests.
 * @internal
 */
export const ARRAY_SIZE_THRESHOLD = 8

function sameValueZero(a: unknown, b: unknown) {
	return a === b || Object.is(a, b)
}

/**
 * A signal often has just one parent or child. Store the first member inline until
 * a second distinct member arrives. Once allocated, the array or Set is reused
 * across captures, even if the collection empties.
 * @internal
 */
export class ArraySet<T> {
	private first?: T
	private items?: (T | undefined)[] | Set<T>
	private count = 0

	/** An empty set can still have backing storage. */
	// eslint-disable-next-line tldraw/no-setter-getter
	get isEmpty() {
		return this.count === 0
	}

	/** Returns false if this item is already present. */
	add(elem: T) {
		const items = this.items
		if (!items) {
			if (!this.count) {
				this.first = elem
			} else {
				if (sameValueZero(this.first, elem)) return false
				const array = new Array<T | undefined>(ARRAY_SIZE_THRESHOLD)
				array[0] = this.first
				array[1] = elem
				this.items = array
				this.first = undefined
			}
		} else if (Array.isArray(items)) {
			if (this.indexOf(items, elem) !== -1) return false
			if (this.count === ARRAY_SIZE_THRESHOLD) {
				const set = new Set(items as T[])
				set.add(elem)
				this.items = set
			} else {
				items[this.count] = elem
			}
		} else {
			items.add(elem)
			if (items.size === this.count) return false
		}
		this.count++
		return true
	}

	/** Returns false if this item was absent. */
	remove(elem: T) {
		const items = this.items
		if (!items) {
			if (!this.count || !sameValueZero(this.first, elem)) return false
			this.first = undefined
		} else if (Array.isArray(items)) {
			const idx = this.indexOf(items, elem)
			if (idx === -1) return false
			items[idx] = items[this.count - 1]
			items[this.count - 1] = undefined
		} else if (!items.delete(elem)) {
			return false
		}
		this.count--
		return true
	}

	/** Visits the members without creating an iterator. */
	visit(visitor: (item: T) => void) {
		const items = this.items
		if (!items) {
			if (this.count) visitor(this.first!)
		} else if (Array.isArray(items)) {
			for (let i = 0; i < this.count; i++) visitor(items[i]!)
		} else {
			items.forEach(visitor)
		}
	}

	/** Iterates in the same order as visit. */
	*[Symbol.iterator]() {
		const items = this.items
		if (!items) {
			if (this.count) yield this.first!
		} else if (Array.isArray(items)) {
			for (let i = 0; i < this.count; i++) yield items[i]!
		} else {
			yield* items
		}
	}

	private indexOf(items: (T | undefined)[], elem: T) {
		for (let i = 0; i < this.count; i++) {
			if (sameValueZero(items[i], elem)) return i
		}
		return -1
	}

	/** Uses native Set equality even before promotion. */
	has(elem: T) {
		const items = this.items
		if (!items) return this.count === 1 && sameValueZero(this.first, elem)
		return Array.isArray(items) ? this.indexOf(items, elem) !== -1 : items.has(elem)
	}

	/** Releases references to members and preserves the backing collection. */
	clear() {
		const items = this.items
		if (!items) this.first = undefined
		else if (Array.isArray(items)) items.fill(undefined, 0, this.count)
		else items.clear()
		this.count = 0
	}

	/** Returns undefined when the set is empty or has more than one member. */
	getOnly(): T | undefined {
		if (this.count !== 1) return undefined
		const items = this.items
		if (!items) return this.first
		return Array.isArray(items) ? items[0] : items.values().next().value
	}

	/** Includes the inline member before the array is allocated. */
	size() {
		return this.count
	}
}
