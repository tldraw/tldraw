import { act, render } from '@testing-library/react'
import { Atom, atom } from '@tldraw/state'
import { StrictMode, useLayoutEffect } from 'react'
import { createUseMembership } from './createUseMembership'

type Source = Atom<(string | null)[]>
const useMember = createUseMembership('current', (source: Source) => source.get())

test('shares one subscription per source and updates only IDs entering or leaving the set', () => {
	const source = atom<(string | null)[]>('first', ['a'])
	const other = atom<(string | null)[]>('second', ['a'])
	const renders: string[] = []
	function Reader({ ids, id }: { ids: Source; id: string }) {
		const value = useMember(ids, id)
		renders.push(id)
		return value ? id : '-'
	}
	const view = render(
		<>
			<Reader ids={source} id="a" />
			<Reader ids={source} id="b" />
			<Reader ids={source} id="b" />
			<Reader ids={source} id="c" />
			<Reader ids={other} id="a" />
		</>
	)
	expect(source.children.size()).toBe(1)
	expect(view.container.textContent).toBe('a---a')
	renders.length = 0
	act(() => {
		source.set(['a', 'b', 'b', null])
	})
	expect(renders).toEqual(['b', 'b'])
	expect(view.container.textContent).toBe('abb-a')
	renders.length = 0
	act(() => {
		source.set(['b'])
	})
	expect(renders).toEqual(['a'])
	expect(view.container.textContent).toBe('-bb-a')
	view.unmount()
	expect(source.children.isEmpty).toBe(true)
	expect(other.children.isEmpty).toBe(true)
})

test('follows changes of source or ID and reads changes made before subscribing', () => {
	const first = atom<(string | null)[]>('first', [])
	const second = atom<(string | null)[]>('second', ['b'])
	function Reader({ source, id }: { source: Source; id: string }) {
		const value = useMember(source, id)
		useLayoutEffect(() => {
			first.set(['a'])
		}, [])
		return value ? id : '-'
	}
	const tree = (source: Source, id: string) => (
		<StrictMode>
			<Reader source={source} id={id} />
		</StrictMode>
	)
	const view = render(tree(first, 'a'))
	expect(view.container.textContent).toBe('a')
	view.rerender(tree(first, 'b'))
	expect(view.container.textContent).toBe('-')
	view.rerender(tree(second, 'b'))
	expect(view.container.textContent).toBe('b')
	expect(first.children.isEmpty).toBe(true)
	act(() => {
		second.set([null])
	})
	expect(view.container.textContent).toBe('-')
	view.unmount()
	expect(second.children.isEmpty).toBe(true)
})

test('drops a conditional dependency and picks up its current value when needed again', () => {
	const state = {
		editing: atom<string | null>('editing', null),
		hover: atom<string | null>('hover', 'a'),
	}
	const useReady = createUseMembership('ready', ({ editing, hover }: typeof state) => {
		const id = editing.get()
		return id === null ? [] : [id, hover.get()]
	})
	function Reader({ id }: { id: string }) {
		return useReady(state, id) ? id : '-'
	}
	const view = render(
		<>
			<Reader id="a" />
			<Reader id="b" />
			<Reader id="c" />
		</>
	)
	expect(state.hover.children.isEmpty).toBe(true)
	act(() => {
		state.editing.set('b')
	})
	expect(view.container.textContent).toBe('ab-')
	act(() => {
		state.hover.set('b')
	})
	expect(view.container.textContent).toBe('-b-')
	act(() => {
		state.editing.set(null)
	})
	expect(state.hover.children.isEmpty).toBe(true)
	act(() => {
		state.hover.set('c')
		state.editing.set('a')
	})
	expect(view.container.textContent).toBe('a-c')
})

test('notifies readers when a failed read recovers before React renders', () => {
	const source = atom<string | null>('source', 'a')
	const useCurrent = createUseMembership('current', (input: typeof source) => {
		const id = input.get()
		if (id === null) throw new Error('Missing ID')
		return [id]
	})
	function Reader() {
		return useCurrent(source, 'a') ? 'a' : '-'
	}
	const view = render(<Reader />)
	act(() => {
		source.set(null)
		source.set('b')
	})
	expect(view.container.textContent).toBe('-')
})
