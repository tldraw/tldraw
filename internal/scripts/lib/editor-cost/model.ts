// These describe collection cardinalities at editor boundaries. Method costs
// still come from walking the implementation, including calls made by wrappers.
export const resultSizes = new Map(
	Object.entries({
		getSelectedShapeIds: 'selected',
		getSelectedShapes: 'selected',
		getCurrentPageShapeIds: 'page',
		getCurrentPageShapes: 'page',
		getCurrentPageShapesSorted: 'page',
		getCurrentPageShapeIdsSorted: 'page',
		getSortedChildIdsForParent: 'children',
		getShapeAncestors: 'depth',
		getBindingsInvolvingShape: 'bindings',
		getBindingsFromShape: 'bindings',
		getBindingsToShape: 'bindings',
		getPages: 'pages',
		getCulledShapes: 'culled',
		getRenderingShapes: 'rendered',
	})
)

export const propertySizes = new Map(
	Object.entries({
		selectedShapeIds: 'selected',
		boundsVertices: 'vertices',
	})
)

export const fixedCalls = new Set([
	'Error',
	'this._currentPageShapeIds.get',
	'this._parentIdsToChildIds.get',
	'Number.isFinite',
	'Array.isArray',
	'Object.is',
	'Object.prototype.hasOwnProperty.call',
	'Boolean',
])

export const collectionWrites = new Set(['push', 'add', 'set'])
export const collectionCopies = new Set([
	'Array.from',
	'Array',
	'Set',
	'Map',
	'Object.keys',
	'Object.values',
	'Object.entries',
])

export const scans = new Map<string, { callback?: boolean; copy?: boolean; sort?: boolean }>([
	['includes', {}],
	['indexOf', {}],
	['lastIndexOf', {}],
	['find', { callback: true }],
	['findIndex', { callback: true }],
	['findLast', { callback: true }],
	['findLastIndex', { callback: true }],
	['some', { callback: true }],
	['every', { callback: true }],
	['map', { callback: true, copy: true }],
	['filter', { callback: true, copy: true }],
	['forEach', { callback: true }],
	['reduce', { callback: true }],
	['reduceRight', { callback: true }],
	['slice', { copy: true }],
	['reverse', {}],
	['sort', { sort: true, callback: true }],
	['toSorted', { sort: true, callback: true, copy: true }],
	['toReversed', { copy: true }],
	['flat', { copy: true }],
	['flatMap', { callback: true, copy: true }],
	['join', {}],
	['shift', {}],
	['unshift', {}],
	['splice', {}],
])
