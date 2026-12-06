/**
 * The number of items an ArraySet holds in array mode before switching to a Set.
 * Exported only for tests.
 * @internal
 */
export const ARRAY_SIZE_THRESHOLD = 8

const EMPTY = Symbol('empty')

/**
 * Most dependency sets have zero or one item. Keep the first item inline so those
 * sets need no backing collection. Additional items go in a small array, reused
 * across captures. Once promoted to a Set, an ArraySet never goes back.
 * @internal
 */
export class ArraySet<T> {
	private first: T | typeof EMPTY = EMPTY
	private rest: T[] | null = null
	private set: Set<T> | null = null

	/**
	 * Get whether this ArraySet has any elements.
	 */
	// eslint-disable-next-line tldraw/no-setter-getter
	get isEmpty() {
		return this.set ? this.set.size === 0 : this.first === EMPTY
	}

	/**
	 * Add an element to the ArraySet if it is not already present.
	 *
	 * @returns `true` if the element was added, `false` if it was already present
	 */
	add(elem: T) {
		if (this.set) {
			const size = this.set.size
			this.set.add(elem)
			return this.set.size !== size
		}

		if (this.first === EMPTY) {
			this.first = elem
			return true
		}
		if (this.first === elem) return false

		if (!this.rest) {
			// Growing from a one-element array can reserve more slots than we ever use.
			this.rest = new Array<T>(ARRAY_SIZE_THRESHOLD - 1)
			this.rest.length = 1
			this.rest[0] = elem
		} else if (this.rest.indexOf(elem) !== -1) {
			return false
		} else if (this.rest.length < ARRAY_SIZE_THRESHOLD - 1) {
			this.rest.push(elem)
		} else {
			this.set = new Set([this.first, ...this.rest, elem])
			this.first = EMPTY
			this.rest = null
		}
		return true
	}

	/**
	 * Remove an element from the ArraySet if it is present.
	 *
	 * @returns `true` if the element was removed, `false` if it was not present
	 */
	remove(elem: T) {
		if (this.set) return this.set.delete(elem)

		// Traversal order affects effect scheduling. Keep the existing swap-with-last order.
		if (this.first === elem) {
			this.first = this.rest?.length ? this.rest.pop()! : EMPTY
			return true
		}

		if (!this.rest) return false
		const idx = this.rest.indexOf(elem)
		if (idx === -1) return false
		const last = this.rest.pop()!
		if (idx < this.rest.length) this.rest[idx] = last
		return true
	}

	/**
	 * Execute a callback function for each element in the ArraySet.
	 */
	visit(visitor: (item: T) => void) {
		if (this.set) {
			this.set.forEach(visitor)
		} else if (this.first !== EMPTY) {
			visitor(this.first)
			for (let i = 0; this.rest && i < this.rest.length; i++) {
				visitor(this.rest[i])
			}
		}
	}

	/**
	 * Make the ArraySet iterable, allowing it to be used in for...of loops and with spread syntax.
	 */
	*[Symbol.iterator]() {
		if (this.set) {
			yield* this.set
		} else if (this.first !== EMPTY) {
			yield this.first
			for (let i = 0; this.rest && i < this.rest.length; i++) {
				yield this.rest[i]
			}
		}
	}

	/**
	 * Check whether an element is present in the ArraySet.
	 */
	has(elem: T) {
		if (this.set) return this.set.has(elem)
		return this.first === elem || (this.rest !== null && this.rest.indexOf(elem) !== -1)
	}

	/**
	 * Remove all elements from the ArraySet.
	 */
	clear() {
		if (this.set) {
			this.set.clear()
		} else {
			this.first = EMPTY
			// Keep the small array's backing storage for the next capture.
			while (this.rest?.length) this.rest.pop()
		}
	}

	/**
	 * Get the number of elements in the ArraySet.
	 */
	size() {
		if (this.set) return this.set.size
		return this.first === EMPTY ? 0 : 1 + (this.rest?.length ?? 0)
	}
}
