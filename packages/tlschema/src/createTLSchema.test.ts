import { createMigrationSequence, StoreSchema } from '@tldraw/store'
import { T } from '@tldraw/validate'
import { describe, expect, it } from 'vitest'
import { createTLSchema, defaultBindingSchemas, defaultShapeSchemas } from './createTLSchema'
import { TLDefaultBinding } from './records/TLBinding'
import { TLDefaultShape } from './records/TLShape'
import { StyleProp } from './styles/StyleProp'
import { DefaultColorStyle } from './styles/TLColorStyle'

describe('defaultShapeSchemas', () => {
	const expectedShapeTypes: Array<TLDefaultShape['type']> = [
		'arrow',
		'bookmark',
		'draw',
		'embed',
		'frame',
		'geo',
		'group',
		'highlight',
		'image',
		'line',
		'note',
		'text',
		'video',
	]

	it('should contain all default shape types', () => {
		const actualShapeTypes = Object.keys(defaultShapeSchemas)

		expect(actualShapeTypes).toHaveLength(expectedShapeTypes.length)

		for (const shapeType of expectedShapeTypes) {
			expect(actualShapeTypes).toContain(shapeType)
		}
	})

	it('uses the shared color style for geo and arrow shapes', () => {
		expect(defaultShapeSchemas.geo.props?.color).toBe(DefaultColorStyle)
		expect(defaultShapeSchemas.arrow.props?.color).toBe(DefaultColorStyle)
	})
})

describe('defaultBindingSchemas', () => {
	const expectedBindingTypes: Array<TLDefaultBinding['type']> = ['arrow']

	it('should contain all default binding types', () => {
		const actualBindingTypes = Object.keys(defaultBindingSchemas)

		expect(actualBindingTypes).toHaveLength(expectedBindingTypes.length)

		for (const bindingType of expectedBindingTypes) {
			expect(actualBindingTypes).toContain(bindingType)
		}
	})
})

describe('createTLSchema', () => {
	const group = {
		id: 'shape:one',
		typeName: 'shape',
		type: 'group',
		parentId: 'page:one',
		index: 'a1',
		x: 0,
		y: 0,
		rotation: 0,
		isLocked: false,
		opacity: 1,
		props: {},
		meta: {},
	}

	it('validates group shapes and rejects invalid coordinates by default', () => {
		const schema = createTLSchema()
		expect(schema.types.shape.validate(group)).toEqual(group)
		expect(() => schema.types.shape.validate({ ...group, x: 'invalid' })).toThrow()
	})

	it('should create schema with custom shapes', () => {
		const customShapeProps = {
			customProp: T.string,
			color: DefaultColorStyle,
		}

		const customShapes = {
			...defaultShapeSchemas,
			custom: {
				props: customShapeProps,
				migrations: createMigrationSequence({
					sequenceId: 'com.tldraw.shape.custom', // Use the expected format
					sequence: [],
				}),
			},
		}

		const schema = createTLSchema({ shapes: customShapes })

		expect(schema).toBeInstanceOf(StoreSchema)
		const shape = { ...group, type: 'custom', props: { customProp: 'hello', color: 'blue' } }
		expect(schema.types.shape.validate(shape)).toEqual(shape)
		expect(() =>
			schema.types.shape.validate({ ...shape, props: { ...shape.props, customProp: 42 } })
		).toThrow()
	})

	it('should create schema with custom bindings', () => {
		const customBindingProps = {
			customProp: T.number,
		}

		const customBindings = {
			...defaultBindingSchemas,
			custom: {
				props: customBindingProps,
				migrations: createMigrationSequence({
					sequenceId: 'com.tldraw.binding.custom', // Use the expected format
					sequence: [],
				}),
			},
		}

		const schema = createTLSchema({ bindings: customBindings })

		expect(schema).toBeInstanceOf(StoreSchema)
		const binding = {
			id: 'binding:one',
			typeName: 'binding',
			type: 'custom',
			fromId: 'shape:one',
			toId: 'shape:two',
			props: { customProp: 42 },
			meta: {},
		}
		expect(schema.types.binding.validate(binding)).toEqual(binding)
		expect(() =>
			schema.types.binding.validate({ ...binding, props: { customProp: 'invalid' } })
		).toThrow()
	})

	it('registers additional migrations in the serialized schema', () => {
		const migrations = [
			createMigrationSequence({
				sequenceId: 'com.test.additional',
				sequence: [{ id: 'com.test.additional/1', scope: 'store', up: () => {} }],
			}),
		]
		const schema = createTLSchema({ migrations })
		expect(schema.serialize().sequences['com.test.additional']).toBe(1)
	})

	it('should create schema with only specific shapes', () => {
		const minimalShapes = {
			geo: defaultShapeSchemas.geo,
			text: defaultShapeSchemas.text,
			arrow: defaultShapeSchemas.arrow, // Include arrow to satisfy binding dependencies
		}

		const schema = createTLSchema({ shapes: minimalShapes })

		expect(schema).toBeInstanceOf(StoreSchema)
		expect(() => schema.types.shape.validate(group)).toThrow(/group/)
	})

	describe('style property collection and validation', () => {
		it('should throw error for duplicate style property IDs', () => {
			// Create a duplicate style property with same ID as DefaultColorStyle
			const duplicateColorStyle = StyleProp.defineEnum('tldraw:color', {
				defaultValue: 'black',
				values: ['black', 'white'],
			})

			const conflictingShapes = {
				shape1: {
					props: { color: DefaultColorStyle },
				},
				shape2: {
					props: { color: duplicateColorStyle },
				},
			}

			expect(() => createTLSchema({ shapes: conflictingShapes })).toThrow(
				'Multiple StyleProp instances with the same id: tldraw:color'
			)
		})
	})
})
