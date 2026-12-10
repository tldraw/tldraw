// Tests for SPEC.md §19 (flush observers).
import { afterEach, expect, it } from 'vitest'
import { atom } from '../Atom'
import { computed } from '../Computed'
import { react } from '../EffectScheduler'
import { keyedSelector } from '../keyedSelector'
import { addFlushObserver, transact } from '../transactions'

const cleanups: Array<() => void> = []
afterEach(() => cleanups.splice(0).forEach((fn) => fn()))

it('[FO1] reports the changed atoms and every effect visited once, before any runs', () => {
	const a = atom('a', 1)
	const b = atom('b', 1)
	const parity = computed('parity', () => a.get() % 2)
	const runs: string[] = []
	cleanups.push(react('reads a and b', () => runs.push(`ab:${a.get() + b.get()}`)))
	// Visited but not re-run: equality cutoff stops it at the computed.
	cleanups.push(react('reads parity', () => runs.push(`parity:${parity.get()}`)))
	const flushes: Array<{ atoms: string[]; visited: string[]; runsSoFar: number }> = []
	cleanups.push(
		addFlushObserver((atoms, visited) =>
			flushes.push({
				atoms: atoms.map((x) => x.name),
				visited: [...visited].map((r) => r.name).sort(),
				runsSoFar: runs.length,
			})
		)
	)
	runs.length = 0
	transact(() => {
		a.set(3)
		b.set(2)
	})
	expect({ flushes, runs }).toEqual({
		flushes: [{ atoms: ['a', 'b'], visited: ['reads a and b', 'reads parity'], runsSoFar: 0 }],
		runs: ['ab:5'],
	})
})

it('[FO1] reports effects reached by a change made while effects run', () => {
	const source = atom<string | null>('source', null)
	const selector = keyedSelector('selected', () => source.get())
	cleanups.push(() => selector.dispose())
	for (let i = 0; i < 3; i++) cleanups.push(react(`reads a ${i}`, () => selector.has('a')))
	const visited: string[] = []
	cleanups.push(
		addFlushObserver((_atoms, effects) => visited.push(...[...effects].map((e) => e.name)))
	)
	source.set('a')
	expect(visited.filter((name) => name.startsWith('reads a')).sort()).toEqual([
		'reads a 0',
		'reads a 1',
		'reads a 2',
	])
})

it('[FO2] stops reporting once removed', () => {
	const a = atom('a', 1)
	cleanups.push(react('reads a', () => a.get()))
	let calls = 0
	const stop = addFlushObserver(() => calls++)
	a.set(2)
	stop()
	a.set(3)
	expect(calls).toBe(1)
})
