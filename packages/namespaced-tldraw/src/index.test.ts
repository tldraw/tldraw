import * as tldraw from './index'

it('exports Tldraw and constructs a Vec at the origin', () => {
	expect(tldraw).toHaveProperty('Tldraw')
	expect(new tldraw.Vec()).toMatchObject({ x: 0, y: 0 })
})

it('exports types from tldraw', () => {
	const _thing: tldraw.VecModel = { x: 0, y: 0 }
})
