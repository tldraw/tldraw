/* eslint-disable tldraw/no-direct-storage */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
	clearLocalStorage,
	clearSessionStorage,
	deleteFromLocalStorage,
	deleteFromSessionStorage,
	getFromLocalStorage,
	getFromSessionStorage,
	setInLocalStorage,
	setInSessionStorage,
} from './storage'

describe('storage', () => {
	// Stub the Window accessors rather than assigning to `global.localStorage`: jsdom defines
	// these as getters that assignment can't overwrite, and each read returns a fresh wrapper,
	// so a spy on one instance wouldn't be seen by the next read.
	function stubStorage(name: 'localStorage' | 'sessionStorage') {
		const mock = {
			getItem: vi.fn(),
			setItem: vi.fn(),
			removeItem: vi.fn(),
			clear: vi.fn(),
		}
		vi.spyOn(window, name, 'get').mockReturnValue(mock as any)
	}

	beforeEach(() => {
		stubStorage('localStorage')
		stubStorage('sessionStorage')
	})

	afterEach(() => {
		vi.restoreAllMocks()
	})

	describe.each([
		[
			'localStorage',
			getFromLocalStorage,
			setInLocalStorage,
			deleteFromLocalStorage,
			clearLocalStorage,
		],
		[
			'sessionStorage',
			getFromSessionStorage,
			setInSessionStorage,
			deleteFromSessionStorage,
			clearSessionStorage,
		],
	] as const)('%s', (name, read, write, remove, clear) => {
		it('reads the requested key from the selected store', () => {
			vi.mocked(window[name].getItem).mockReturnValue('saved')
			expect(read('key')).toBe('saved')
			expect(window[name].getItem).toHaveBeenCalledWith('key')
		})
		it('returns null when reading fails', () => {
			vi.mocked(window[name].getItem).mockImplementation(unavailable)
			expect(read('key')).toBeNull()
			expect(window[name].getItem).toHaveBeenCalledWith('key')
		})
		it('attempts the write and tolerates a quota error', () => {
			vi.mocked(window[name].setItem).mockImplementation(unavailable)
			write('key', 'value')
			expect(window[name].setItem).toHaveBeenCalledWith('key', 'value')
		})
		it('attempts to remove the requested key even when storage is unavailable', () => {
			vi.mocked(window[name].removeItem).mockImplementation(unavailable)
			remove('key')
			expect(window[name].removeItem).toHaveBeenCalledWith('key')
		})
		it('tolerates failure to clear the selected store', () => {
			vi.mocked(window[name].clear).mockImplementation(unavailable)
			clear()
			expect(window[name].clear).toHaveBeenCalledTimes(1)
		})
	})
	function unavailable(): never {
		throw new Error('Storage unavailable')
	}
})
