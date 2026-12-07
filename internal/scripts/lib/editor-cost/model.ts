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

export const scans = new Set([
	'includes',
	'indexOf',
	'lastIndexOf',
	'find',
	'findIndex',
	'findLast',
	'findLastIndex',
	'some',
	'every',
	'map',
	'filter',
	'forEach',
	'reduce',
	'reduceRight',
	'slice',
	'reverse',
	'sort',
	'toSorted',
	'toReversed',
	'flat',
	'flatMap',
	'join',
	'shift',
	'unshift',
	'splice',
])
export const copies = new Set([
	'map',
	'filter',
	'slice',
	'toSorted',
	'toReversed',
	'flat',
	'flatMap',
])
