import * as ts from 'typescript/unstable/ast'
import { Work } from './cost'
import { copies, fixedCalls, propertySizes, resultSizes, scans } from './model'
import {
	type EditorSource,
	type Fn,
	editorPath,
	fileOf,
	isComputed,
	line,
	parseEditor,
} from './source'

interface Closure {
	fn: Fn
	env: Map<string, Value>
}
interface Value {
	// An empty size is bounded independently of the input. Undefined means we
	// haven't inferred a size, and must introduce a symbol if this value is scanned.
	size?: string
	item?: Value
	bound?: string
	callback?: Closure
	cache?: Closure
	editor?: boolean
	indexed?: boolean
	partition?: string
}
interface Frame {
	caches: Map<string, Closure>
	result?: Value
	recursion?: string
}
interface Context {
	env: Map<string, Value>
	work: Work
	frame: Frame
}

function isLoop(node: ts.Node) {
	return (
		ts.isForOfStatement(node) ||
		ts.isForInStatement(node) ||
		ts.isForStatement(node) ||
		ts.isWhileStatement(node) ||
		ts.isDoStatement(node)
	)
}

function label(node: ts.Node) {
	return node.getText().replace(/\s+/g, ' ').slice(0, 85)
}
const locations = new WeakMap<ts.Node, string>()
function at(node: ts.Node, what: string) {
	let location = locations.get(node)
	if (!location) {
		const file = fileOf(node)
		location = ' (' + (file === editorPath ? '' : file + ' ') + 'L' + line(node) + ')'
		locations.set(node, location)
	}
	return what + location
}
function join(a: Value | undefined, b: Value, node: ts.Node, ctx: Context): Value {
	if (!a || a.size === '') return b
	if (b.size === '' || b.size === undefined) return a
	if (a.size && a.size !== b.size) {
		ctx.work.unknown.add(at(node, 'Alternative sizes ' + a.size + ' and ' + b.size))
		return {}
	}
	return b
}

// In a loop, "if (!index) { index = new Map(); ... }" can run only once
// per declaration. Fall back to the full loop cost if another use could
// reset or shadow the variable, including destructuring assignments.
function initializesOnce(node: ts.IfStatement, declaration: ts.Identifier, scope: ts.Block) {
	const test = node.expression
	if (
		!ts.isPrefixUnaryExpression(test) ||
		test.operator !== ts.SyntaxKind.ExclamationToken ||
		!ts.isIdentifier(test.operand) ||
		test.operand.text !== declaration.text ||
		!ts.isBlock(node.thenStatement)
	)
		return false
	const first = node.thenStatement.statements[0]
	if (!first || !ts.isExpressionStatement(first)) return false
	const assignment = first.expression
	if (
		!ts.isBinaryExpression(assignment) ||
		assignment.operatorToken.kind !== ts.SyntaxKind.EqualsToken ||
		!ts.isIdentifier(assignment.left) ||
		assignment.left.text !== declaration.text ||
		!ts.isNewExpression(assignment.right)
	)
		return false

	const readsAndWrites = [declaration, test.operand, assignment.left]
	function unsafeUse(n: ts.Node): boolean {
		if (ts.isIdentifier(n) && n.text === declaration.text) {
			if (readsAndWrites.includes(n)) return false
			const p = n.parent
			return !(
				ts.isPropertyAccessExpression(p) ||
				ts.isCallExpression(p) ||
				(ts.isShorthandPropertyAssignment(p) && ts.isCallExpression(p.parent.parent))
			)
		}
		return !!n.forEachChild((child) => unsafeUse(child) || undefined)
	}
	return !unsafeUse(scope)
}

class Analysis {
	private readonly active = new Map<Fn, Frame>()
	private calls = 0
	private recursiveEdges = 0
	private readonly summaries = new Map<Fn, { work: Work; value: Value }>()
	private readonly symbols = new Map<ts.Node, string>()
	private readonly allocatedIn = new WeakMap<Value, Work>()
	private readonly locals = new WeakMap<
		Value,
		{ name: ts.Identifier; scope: ts.Block; work: Work }
	>()

	// Keep source lines out of dimensions so moving a method does not change its cost.
	private symbol(node: ts.Node, prefix: string) {
		let name = this.symbols.get(node)
		if (!name) {
			name = prefix + (this.symbols.size + 1)
			this.symbols.set(node, name)
		}
		return name
	}

	private sizeOf(value: Value | undefined, node: ts.Node, ctx: Context) {
		if (value?.size !== undefined) return value.size
		const name = ts.isIdentifier(node) ? node.text : this.symbol(node, 'size')
		ctx.work.unknown.add(at(node, 'Uninferred collection size ' + name))
		return name
	}

	constructor(
		private source: EditorSource,
		private warm: boolean
	) {}

	run(method: Fn) {
		const work = new Work()
		this.invoke(
			{ fn: method, env: new Map() },
			[],
			{ work, env: new Map(), frame: { caches: new Map() } },
			method
		)
		return work.result()
	}

	private invoke(closure: Closure, args: Value[], caller: Context, site: ts.Node): Value {
		const { fn } = closure
		const name =
			this.source.helpers.get(fn)?.name ??
			((!ts.isArrowFunction(fn) && fn.name?.getText()) ||
				(ts.isCallExpression(site) ? label(site.expression) : 'callback'))
		const cached = ts.isMethodDeclaration(fn) && isComputed(fn) && this.warm
		const size = this.source.methods.get(name) === fn ? resultSizes.get(name) : undefined
		if (cached && size !== undefined) return { size }
		const active = this.active.get(fn)
		if (active) {
			this.recursiveEdges++
			// A parent walk visits one level per recursive call. Other recursion
			// can branch, so assigning it a linear bound would hide real work.
			const first = ts.isCallExpression(site) ? site.arguments[0]?.getText() : undefined
			if (
				first &&
				(/^(?:[\w$]+\.)?parent(?:Id)?$/.test(first) || first.startsWith('this.getShapeParent('))
			) {
				active.recursion = 'depth'
			} else if (name === 'visitDescendants' || name === 'pushShapeWithDescendants') {
				active.recursion = 'descendants'
			} else {
				caller.work.unknown.add(at(site, 'Unresolved recursion in ' + name))
			}
			return { size }
		}
		// Reuse argument-free summaries only when they are independent of the
		// active recursion stack and do not return a closure or mutable collection.
		const reusable =
			!cached && !fn.parameters.length && !closure.env.size && ts.isMethodDeclaration(fn)
		const summary = reusable && this.summaries.get(fn)
		if (summary) {
			caller.work.merge(summary.work, at(site, name))
			return { ...summary.value }
		}
		const edges = this.recursiveEdges
		if (++this.calls > 50000 || this.active.size > 60) {
			caller.work.unknown.add('Stopped expanding the call graph at the analysis limit')
			return { size }
		}
		const ctx: Context = {
			env: new Map(closure.env),
			work: new Work(),
			frame: { caches: new Map() },
		}
		if (ts.isMethodDeclaration(fn))
			ctx.env.set('this', { editor: this.source.methods.get(name) === fn })
		this.active.set(fn, ctx.frame)
		fn.parameters.forEach((param, i) => {
			const key = param.name.getText()
			const dimension = name === 'deselect' && key === 'shapes' ? 'removed' : key
			const fallback = () => {
				const initial = this.visit(param.initializer, ctx)
				if (param.initializer && site !== fn) return initial
				return { ...initial, size: dimension, editor: param.type?.getText() === 'Editor' }
			}
			const arg = ts.isCallExpression(site) ? site.arguments[i] : undefined
			if (param.dotDotDotToken && ts.isCallExpression(site)) {
				ctx.env.set(key, arg && ts.isSpreadElement(arg) ? args[i] : { size: '' })
			} else {
				ctx.env.set(key, args[i] ?? fallback())
			}
		})
		if (fn.body) {
			const value = this.visit(fn.body, ctx)
			if (!ts.isBlock(fn.body)) ctx.frame.result = value
		}
		this.active.delete(fn)
		if (!cached) {
			const recursion = ctx.frame.recursion
			if (recursion) ctx.work.add([], at(site, recursion + ' traversal'))
			caller.work.merge(
				ctx.work,
				at(site, name),
				recursion ? [recursion] : [],
				recursion === 'descendants' ? 'children' : undefined
			)
		}
		const result = size === undefined ? (ctx.frame.result ?? {}) : { ...ctx.frame.result, size }
		if (
			reusable &&
			edges === this.recursiveEdges &&
			!result.callback &&
			!result.cache &&
			!result.item &&
			result.size !== ''
		) {
			this.summaries.set(fn, { work: ctx.work, value: { ...result } })
		}
		return result
	}

	private visit(node: ts.Node | undefined, ctx: Context): Value {
		if (!node || ts.isTypeNode(node)) return {}
		if (node.kind === ts.SyntaxKind.ThisKeyword) return ctx.env.get('this') ?? {}
		if (ts.isIdentifier(node)) {
			const local = ctx.env.get(node.text)
			if (local) return local
			const helper = this.source.references.get(node)?.fn
			return helper ? { callback: { fn: helper, env: new Map() } } : {}
		}
		if (
			ts.isAsExpression(node) ||
			ts.isNonNullExpression(node) ||
			ts.isParenthesizedExpression(node) ||
			ts.isSatisfiesExpression(node) ||
			ts.isTypeAssertion(node)
		)
			return this.visit(node.expression, ctx)
		if (ts.isBlock(node)) {
			const local = { ...ctx, env: new Map(ctx.env) }
			for (const statement of node.statements) this.visit(statement, local)
			return {}
		}
		if (
			ts.isFunctionDeclaration(node) ||
			ts.isFunctionExpression(node) ||
			ts.isArrowFunction(node)
		) {
			const value = { callback: { fn: node, env: ctx.env } }
			if (!ts.isArrowFunction(node) && node.name) ctx.env.set(node.name.getText(), value)
			return value
		}
		if (ts.isVariableDeclaration(node)) {
			const value = this.visit(node.initializer, ctx)
			if (ts.isIdentifier(node.name)) {
				ctx.env.set(node.name.text, value)
				const statement = node.parent.parent
				if (!node.initializer && ts.isVariableStatement(statement) && ts.isBlock(statement.parent))
					this.locals.set(value, { name: node.name, scope: statement.parent, work: ctx.work })
			} else
				for (const binding of node.name.elements) {
					if (ts.isBindingElement(binding) && binding.name)
						ctx.env.set(binding.name.getText(), {
							size: propertySizes.get((binding.propertyName ?? binding.name).getText()),
						})
				}
			return value
		}
		if (ts.isIfStatement(node) && ts.isPrefixUnaryExpression(node.expression)) {
			const value = ctx.env.get(node.expression.operand.getText())
			const local = value && this.locals.get(value)
			if (local && local.work !== ctx.work && initializesOnce(node, local.name, local.scope)) {
				const work = new Work()
				this.visit(node.thenStatement, { ...ctx, work })
				local.work.merge(work, at(node, 'initialize ' + local.name.text + ' once'))
				this.visit(node.elseStatement, ctx)
				return {}
			}
		}
		if (ts.isReturnStatement(node)) {
			const value = this.visit(node.expression, ctx)
			ctx.frame.result = join(ctx.frame.result, value, node, ctx)
			return value
		}
		if (ts.isPropertyAccessExpression(node)) {
			const receiver = this.visit(node.expression, ctx)
			const helper = this.source.references.get(node.name)
			if (helper) return { callback: { fn: helper.fn, env: new Map() } }
			const key = node.name.text
			if (key === 'typeName' && node.expression.kind === ts.SyntaxKind.ThisKeyword)
				return { size: '' }
			if (key === 'length' || key === 'size')
				return { bound: receiver.size, partition: receiver.partition }
			return { size: propertySizes.get(key) }
		}
		if (ts.isElementAccessExpression(node)) {
			const object = this.visit(node.expression, ctx)
			this.visit(node.argumentExpression, ctx)
			const cache = ctx.frame.caches.get(node.getText())
			return cache ? { cache } : (object.item ?? {})
		}
		if (ts.isConditionalExpression(node)) {
			this.visit(node.condition, ctx)
			return join(this.visit(node.whenTrue, ctx), this.visit(node.whenFalse, ctx), node, ctx)
		}
		if (ts.isBinaryExpression(node)) {
			const left = this.visit(node.left, ctx)
			const right = this.visit(node.right, ctx)
			if (node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
				if (ts.isIdentifier(node.left)) ctx.env.set(node.left.text, right)
				if (ts.isElementAccessExpression(node.left) && right.cache)
					ctx.frame.caches.set(node.left.getText(), right.cache)
			}
			if (
				node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
				node.operatorToken.kind === ts.SyntaxKind.BarBarToken
			)
				return join(left, right, node, ctx)
			return { bound: left.bound ?? right.bound, partition: left.partition ?? right.partition }
		}
		if (ts.isArrayLiteralExpression(node)) {
			let result: Value = { size: '' }
			this.allocatedIn.set(result, ctx.work)
			for (const element of node.elements) {
				const value = this.visit(element, ctx)
				if (ts.isSpreadElement(element)) result = { size: value.size }
				else result.item = value
			}
			return result
		}
		if (ts.isSpreadElement(node)) {
			const value = this.visit(node.expression, ctx)
			const size = this.sizeOf(value, node.expression, ctx)
			this.copy(size, node, ctx)
			return { ...value, size }
		}
		if (isLoop(node)) return this.loop(node, ctx)
		if (ts.isCallExpression(node) || ts.isNewExpression(node)) return this.call(node, ctx)
		node.forEachChild((child) => {
			this.visit(child, ctx)
		})
		return {}
	}

	private loop(
		node:
			| ts.ForOfStatement
			| ts.ForInStatement
			| ts.ForStatement
			| ts.WhileStatement
			| ts.DoStatement,
		ctx: Context
	): Value {
		const body = { ...ctx, env: new Map(ctx.env), work: new Work() }
		let bound: string | undefined
		let partition: string | undefined
		if (ts.isForOfStatement(node) || ts.isForInStatement(node)) {
			const collection = this.visit(node.expression, ctx)
			bound = this.sizeOf(collection, node.expression, ctx)
			partition = collection.partition
			if (ts.isVariableDeclarationList(node.initializer)) {
				body.env.set(node.initializer.declarations[0].name.getText(), collection.item ?? {})
			}
		} else if (ts.isForStatement(node)) {
			const init = { ...body, work: ctx.work }
			this.visit(node.initializer, init)
			const condition = this.visit(node.condition, body)
			bound = condition.bound
			partition = condition.partition
			if (node.initializer && ts.isVariableDeclarationList(node.initializer)) {
				bound ??= body.env.get(node.initializer.declarations[0].name.getText())?.bound
			}
			if (
				bound === undefined &&
				node.condition &&
				/^[\w$]+\s*[<>]=?\s*\d+$/.test(node.condition.getText()) &&
				node.incrementor &&
				/\+\+/.test(node.incrementor.getText())
			)
				bound = ''
			this.visit(node.incrementor, body)
		} else {
			this.visit(node.expression, body)
		}
		if (bound === undefined) {
			bound = this.symbol(node, 'iterations')
			ctx.work.unknown.add(at(node, 'Unknown loop bound ' + bound))
		}
		this.inferGrowth(node.statement, ctx, bound)
		body.work.add([], at(node, 'loop'))
		this.visit(node.statement, body)
		ctx.work.merge(body.work, at(node, 'loop over ' + (bound || 'fixed input')), [bound], partition)
		return {}
	}

	// A collection read early in a loop can contain everything appended by earlier
	// iterations, even if its initializer was empty (e.g. the reading-order rows).
	private inferGrowth(node: ts.Node, ctx: Context, bound: string) {
		if (
			ts.isArrowFunction(node) ||
			ts.isFunctionExpression(node) ||
			ts.isFunctionDeclaration(node) ||
			isLoop(node)
		)
			return
		if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
			const target = ctx.env.get(node.expression.expression.getText())
			const op = node.expression.name.text
			if (target?.size === '' && ['push', 'add', 'set'].includes(op)) {
				// An accumulator outside multiple loops can grow by their product.
				// A single collection dimension cannot express that bound.
				if (this.allocatedIn.get(target) !== ctx.work) {
					target.size = undefined
					ctx.work.unknown.add(at(node, 'Nested collection growth in ' + label(node.expression)))
					return
				}
				target.size = bound
				const first = node.arguments[0]
				if (
					op === 'push' &&
					first &&
					ts.isArrayLiteralExpression(first) &&
					first.elements.length === 1
				) {
					target.partition = this.symbol(node, 'group')
					target.item = { size: target.partition }
					ctx.work.unknown.add(
						at(node, 'Assumed disjoint groups built from the enclosing iteration')
					)
				}
			}
		}
		node.forEachChild((child) => {
			this.inferGrowth(child, ctx, bound)
		})
	}

	private copy(size: string, node: ts.Node, ctx: Context) {
		const via = at(node, label(node))
		ctx.work.add([size], via)
		ctx.work.add([size], via, true)
	}

	private call(node: ts.CallExpression | ts.NewExpression, ctx: Context): Value {
		const callee = node.expression
		const member = ts.isPropertyAccessExpression(callee) ? callee : undefined
		const receiver = this.visit(member?.expression ?? callee, ctx)
		const name = member?.name.text ?? callee.getText()
		const full = callee.getText()
		const params = node.arguments ?? []
		const args = Array.from(params, (arg) => this.visit(arg, ctx))
		const via = at(node, label(callee))
		const fn = member && receiver.editor && this.source.methods.get(name)
		if (fn) {
			const value = this.invoke({ fn, env: new Map() }, args, ctx, node)
			// Top-level subtrees are disjoint. Visiting every root and its descendants
			// visits each page shape once, even on a deeply nested page.
			if (
				name === 'getSortedChildIdsForParent' &&
				params[0]?.getText() === 'this.getCurrentPageId()'
			) {
				return { size: 'page', partition: 'descendants' }
			}
			return value
		}

		if (full === 'this.store.createComputedCache' && args[1]?.callback)
			return { cache: args[1].callback }
		if (name === 'get' && receiver.indexed) return {}
		if (name === 'get' && receiver.cache) {
			// A hit skips the computation but the caller can still iterate its result.
			const value = this.invoke(
				receiver.cache,
				args,
				this.warm ? { ...ctx, work: new Work() } : ctx,
				node
			)
			if (full === 'this._getBindingsIndexCache().get') return { size: 'bindings' }
			return value
		}
		if (full === 'this.history.batch' || full === 'transact') {
			if (args[0]?.callback) return this.invoke(args[0].callback, [], ctx, node)
		}
		if (full === 'this.store.get' || full === 'InstancePageStateRecordType.createId') return {}
		if (name === 'startsWith' && params[0] && ts.isStringLiteral(params[0])) return {}
		if (ts.isNewExpression(node) && ['Box', 'Mat', 'Vec'].includes(full)) return {}
		const helper = member ? this.source.references.get(member.name)?.fn : undefined
		if (helper) return this.invoke({ fn: helper, env: new Map() }, args, ctx, node)
		if (!member && receiver.callback) return this.invoke(receiver.callback, args, ctx, node)
		if (
			fixedCalls.has(full) ||
			full.startsWith('Math.') ||
			['has', 'delete', 'at', 'pop', 'keys', 'values', 'entries', 'translate', 'rotate'].includes(
				name
			)
		)
			return {}
		if (name === 'push' || name === 'add' || name === 'set') {
			ctx.work.add([], via, true)
			return {}
		}
		if (
			full === 'Array.from' ||
			full === 'Array' ||
			full === 'Set' ||
			full === 'Map' ||
			full === 'Object.keys' ||
			full === 'Object.values' ||
			full === 'Object.entries'
		) {
			const indexed = full === 'Map' || full === 'Set'
			if (!params.length) {
				const result = { size: '', indexed }
				this.allocatedIn.set(result, ctx.work)
				return result
			}
			const size = this.sizeOf(args[0], params[0], ctx)
			this.copy(size, node, ctx)
			if (full === 'Array.from' && params[1])
				this.callback(args[1], node, ctx, [size], args[0].item)
			return { size, indexed }
		}
		if (member && scans.has(name)) {
			const size = this.sizeOf(receiver, member.expression, ctx)
			const sort = name === 'sort' || name === 'toSorted'
			const factors = sort && size ? [size, 'log(' + size + ')'] : [size]
			ctx.work.add(factors, via)
			if (copies.has(name)) ctx.work.add([size], via, true)
			if (
				params[0] &&
				(sort ||
					[
						'map',
						'flatMap',
						'filter',
						'forEach',
						'find',
						'findIndex',
						'findLast',
						'findLastIndex',
						'some',
						'every',
						'reduce',
						'reduceRight',
					].includes(name))
			) {
				this.callback(args[0], node, ctx, factors, receiver.item)
			}
			if (name === 'flat' || name === 'flatMap') {
				if (!receiver.partition) ctx.work.unknown.add(at(node, 'Unknown flattened output size'))
			}
			if (copies.has(name) || sort || name === 'reverse') return { size }
			if (name === 'find') return receiver.item ?? {}
			return {}
		}
		ctx.work.unknown.add(via)
		return {}
	}

	private callback(
		value: Value,
		node: ts.CallExpression | ts.NewExpression,
		ctx: Context,
		factors: string[],
		item?: Value
	) {
		if (!value.callback) {
			if (node.arguments?.[0]?.getText() !== 'Boolean')
				ctx.work.unknown.add(at(node, 'Unknown callback ' + label(node)))
			return
		}
		const work = new Work()
		if (value.callback.fn.body) {
			this.inferGrowth(value.callback.fn.body, { ...ctx, env: value.callback.env }, factors[0])
		}
		this.invoke(value.callback, [item ?? {}], { ...ctx, work }, node)
		ctx.work.merge(work, '', factors)
	}
}

export async function analyze(
	input: string | Record<string, string>,
	{ names = [], includeHelpers = false }: { names?: string[]; includeHelpers?: boolean } = {}
) {
	const tree = await parseEditor(typeof input === 'string' ? { [editorPath]: input } : input)
	const targets = [...tree.methods].map(([name, fn]) => ({
		name,
		fn,
		file: editorPath,
		kind: 'method' as const,
	}))
	const helpers = [...tree.helpers.values()].map((h) => ({ ...h, kind: 'helper' as const }))
	return [...targets, ...helpers]
		.filter(({ name, file, kind }) =>
			names.length
				? names.includes(name) || names.includes(file + '#' + name)
				: kind === 'method' || includeHelpers
		)
		.map(({ name, fn, file, kind }) => ({
			name,
			file,
			kind,
			dependencies: [...(tree.dependencies.get(fn) ?? [])].sort(),
			id: kind === 'method' ? name : file + '#' + name,
			line: line(ts.isMethodDeclaration(fn) ? fn.name : fn),
			computed: ts.isMethodDeclaration(fn) && isComputed(fn),
			warm: new Analysis(tree, true).run(fn),
			cold: new Analysis(tree, false).run(fn),
		}))
}
export type Method = Awaited<ReturnType<typeof analyze>>[number]
