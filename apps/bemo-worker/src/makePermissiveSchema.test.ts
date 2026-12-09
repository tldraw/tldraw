import { makePermissiveSchema } from './makePermissiveSchema'

it('accepts custom shape props but still requires a valid parent', () => {
	const type = makePermissiveSchema().getType('shape')
	const shape = {
		id: 'shape:chart',
		typeName: 'shape',
		type: 'custom-chart',
		parentId: 'page:main',
		x: 0,
		y: 0,
		rotation: 0,
		index: 'a1',
		opacity: 1,
		isLocked: false,
		props: { values: [2, 3] },
		meta: {},
	}
	expect(type.validate(shape)).toEqual(shape)
	expect(() => type.validate({ ...shape, parentId: 'asset:invalid' })).toThrow(/parentId/)
})

it('accepts custom bindings but requires both endpoints to be shapes', () => {
	const type = makePermissiveSchema().getType('binding')
	const binding = {
		id: 'binding:link',
		typeName: 'binding',
		type: 'custom-link',
		fromId: 'shape:a',
		toId: 'shape:b',
		props: { weight: 2 },
		meta: {},
	}
	expect(type.validate(binding)).toEqual(binding)
	expect(() => type.validate({ ...binding, fromId: 'page:main' })).toThrow(/fromId/)
	expect(() => type.validate({ ...binding, toId: 'page:main' })).toThrow(/toId/)
})
