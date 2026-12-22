import { deleteFromLocalStorage, setInLocalStorage } from '@tldraw/utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
	type TLUserPreferences,
	USER_COLORS,
	defaultUserPreferences,
	userTypeValidator,
} from './TLUserPreferences'

describe('TLUserPreferences consistency', () => {
	const valid = {
		id: 'user-1',
		name: 'Sam',
		color: '#123456',
		locale: 'fr',
		animationSpeed: 1.5,
		areKeyboardShortcutsEnabled: true,
		edgeScrollSpeed: 2,
		colorScheme: 'dark',
		isSnapMode: false,
		isWrapMode: true,
		isDynamicSizeMode: false,
		isPasteAtCursorMode: true,
		enhancedA11yMode: true,
		inputMode: 'mouse',
		isZoomDirectionInverted: false,
		showTooltips: true,
	} satisfies Required<TLUserPreferences>

	it('defaultUserPreferences contains all TLUserPreferences keys (except id)', () => {
		const defaultKeys = Object.keys(defaultUserPreferences).sort()
		const expected = Object.keys(valid)
			.filter((key) => key !== 'id')
			.sort()

		expect(defaultKeys).toEqual(expected)
	})

	it('accepts a complete set of preferences', () => {
		expect(userTypeValidator.validate(valid)).toEqual(valid)
	})
	it.each(Object.entries(valid))('rejects an invalid value for %s', (key, value) => {
		const invalid =
			key === 'colorScheme' || key === 'inputMode'
				? 'unknown'
				: typeof value === 'string'
					? 42
					: 'invalid'
		expect(() => userTypeValidator.validate({ ...valid, [key]: invalid })).toThrow()
	})
})

describe('loading stored preferences', () => {
	afterEach(() => {
		deleteFromLocalStorage('TLDRAW_USER_DATA_v3')
		vi.resetModules()
	})

	it.each([
		['corrupt json', '{not json'],
		['a snapshot whose user is not an object', JSON.stringify({ version: 1, user: null })],
	])('falls back to fresh preferences for %s', async (_label, stored) => {
		setInLocalStorage('TLDRAW_USER_DATA_v3', stored)
		const { getUserPreferences } = await import('./TLUserPreferences')
		const { id, color } = getUserPreferences()
		expect(id).toMatch(/\S/)
		expect(USER_COLORS).toContain(color)
		vi.resetModules()
		setInLocalStorage('TLDRAW_USER_DATA_v3', stored)
		const fresh = await import('./TLUserPreferences')
		expect(fresh.getUserPreferences().id).not.toBe(id)
	})

	it('retains valid stored preferences', async () => {
		const user = { id: 'saved-user', color: '#123456', name: 'Sam' }
		setInLocalStorage('TLDRAW_USER_DATA_v3', JSON.stringify({ version: 14, user }))
		const { getUserPreferences } = await import('./TLUserPreferences')
		expect(getUserPreferences()).toEqual(user)
	})
})

describe('the channel that syncs preferences between tabs', () => {
	afterEach(() => {
		vi.unstubAllGlobals()
		vi.unstubAllEnvs()
		vi.resetModules()
	})

	const load = async (channel: object) => {
		vi.stubEnv('NODE_ENV', 'production')
		vi.stubGlobal(
			'BroadcastChannel',
			vi.fn(function () {
				return channel
			})
		)
		vi.resetModules()
		await import('./TLUserPreferences')
	}

	it("doesn't keep a Node process running", async () => {
		const channel = { addEventListener: vi.fn(), postMessage: vi.fn(), unref: vi.fn() }
		await load(channel)
		expect(channel.addEventListener).toHaveBeenCalledWith('message', expect.any(Function))
		expect(channel.unref).toHaveBeenCalledOnce()
	})

	it('works in a browser, where it has no unref', async () => {
		const channel = { addEventListener: vi.fn(), postMessage: vi.fn() }
		await load(channel)
		expect(channel.addEventListener).toHaveBeenCalledOnce()
	})
})
