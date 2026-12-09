import { MouseEvent } from 'react'
import { describe, expect, it } from 'vitest'
import { isMultiSelectPick } from './reaction-picker'

function click(overrides: Partial<MouseEvent> = {}): MouseEvent {
	return {
		metaKey: false,
		ctrlKey: false,
		shiftKey: false,
		altKey: false,
		button: 0,
		...overrides,
	} as MouseEvent
}

describe('isMultiSelectPick', () => {
	it('returns true for a Shift pick', () => {
		expect(isMultiSelectPick(click({ shiftKey: true }))).toBe(true)
	})

	it('returns false for a plain pick', () => {
		expect(isMultiSelectPick(click())).toBe(false)
	})

	// custom palettes may call onSelect without an event; that must keep today's close-on-pick
	it('returns false without an event', () => {
		expect(isMultiSelectPick(undefined)).toBe(false)
	})

	it.each(['metaKey', 'ctrlKey', 'altKey'] as const)(
		'does not treat a %s pick as multi-select',
		(modifier) => {
			expect(isMultiSelectPick(click({ [modifier]: true }))).toBe(false)
		}
	)
})
