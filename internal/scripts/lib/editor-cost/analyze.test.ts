import { describe, expect, it } from 'vitest'
import { analyze } from './analyze'
import { compareTerms, format } from './cost'
import { compare, html, time } from './report'
import { editorPath } from './source'
import { workspaceFiles } from './workspace'

async function fixture(body: string) {
	const methods = await analyze('class Editor {\n' + body + '\n}')
	return Object.fromEntries(methods.map((m) => [m.name, m]))
}

describe('editor cost analysis', () => {
	it('preserves independent sizes through local variables, wrappers and callbacks', async () => {
		const m = await fixture(`
			scan(xs, ys) { return xs.filter(x=>ys.includes(x)) }
			local(xs, ys) { const remaining = xs.filter(x=>ys.includes(x)); return remaining }
			wrapper(a,b) { return this.local(a,b) }
			indexed(xs,ys) { const set = new Set(ys); return xs.filter(x=>set.has(x)) }
		`)
		expect(time(m.scan.cold)).toBe('O(xs × ys)')
		expect(time(m.local.cold)).toBe('O(xs × ys)')
		expect(time(m.wrapper.cold)).toBe('O(a × b)')
		expect(m.wrapper.cold.time[0].via).toContain('local')
		expect(time(m.indexed.cold)).toBe('O(xs + ys)')
		expect(format(m.indexed.cold.entries)).toBe('O(xs + ys)')
	})

	it('accounts for chained calls, comparator work and fixed-size inner loops', async () => {
		const m = await fixture(`
			sorted(xs,ys){ return Array.from(xs).sort((a,b)=>ys.indexOf(a)-ys.indexOf(b)) }
			pairs(xs){ for (const x of xs) for (const i of [0,1]) consume(x,i) }
			indexed(xs){ for(let i=0,n=xs.length;i<n;i++) xs.includes(i) }
		`)
		expect(time(m.sorted.cold)).toBe('O(xs × ys × log(xs))')
		expect(format(m.sorted.cold.entries)).toBe('O(xs)')
		expect(time(m.pairs.cold)).toBe('O(xs) + ?')
		expect(time(m.indexed.cold)).toBe('O(xs^2)')
	})

	it('charges lazy index construction once per declaration unless the index can be reset', async () => {
		const build = 'if (!index) { index = new Map(); for (const y of ys) index.set(y, y) }'
		const m = await fixture(`
			once(xs,ys){ let index; for (const x of xs) { ${build} index.has(x) } }
			reset(xs,ys){ let index; for (const x of xs) { ${build} if (x) index = undefined } }
			repeated(xs,ys){ for (const x of xs) { let index; ${build} } }
			nested(groups,xs,ys){ for (const g of groups) { let index; for (const x of xs) { ${build} } } }
		`)
		expect(time(m.once.cold)).toBe('O(xs + ys)')
		expect(format(m.once.cold.entries)).toBe('O(ys)')
		expect(time(m.reset.cold)).toBe('O(xs × ys)')
		expect(time(m.repeated.cold)).toBe('O(xs × ys)')
		expect(time(m.nested.cold)).toBe('O(groups × xs + groups × ys)')
	})

	it('distinguishes cache hits from recomputation through a caller', async () => {
		const m = await fixture(`
			@computed items(){return Array.from(this.getCurrentPageShapeIds())}
			getCurrentPageShapeIds(){return this._currentPageShapeIds.get()}
			caller(){return this.items()}
			consumer(){return this.items().filter(x=>x)}
		`)
		expect(time(m.caller.warm)).toBe('O(1)')
		expect(time(m.caller.cold)).toBe('O(page)')
		expect(time(m.consumer.warm)).toBe('O(page)')
		expect(format(m.consumer.warm.entries)).toBe('O(page)')
	})

	it('flags unresolved calls and recursion, including through callers', async () => {
		const m = await fixture(`
			unknown(){return external()}
			wrapper(){return this.unknown()}
			recur(x){return this.recur(x-1)}
			wait(){while (ready()) tick()}
		`)
		expect(time(m.wrapper.cold)).toBe('?')
		expect(m.wrapper.cold.unknown).toEqual(['external (L3)'])
		expect(m.recur.cold.unknown.join()).toContain('Unresolved recursion')
		expect(m.wait.cold.unknown.join()).toContain('Unknown loop bound')
	})

	it('propagates a regression to unchanged callers and distinguishes incomparable inputs', async () => {
		const old = await analyze(
			'class Editor { scan(xs,ys){return xs.map(x=>x)} caller(a,b){return this.scan(a,b)} }'
		)
		const current = await analyze(
			'class Editor { scan(xs,ys){return xs.map(x=>ys.includes(x))} caller(a,b){return this.scan(a,b)} }'
		)
		expect(compare(old, current)).toContainEqual({
			name: 'caller',
			mode: 'cold',
			metric: 'time',
			change: 'increased',
			before: 'O(a)',
			after: 'O(a × b)',
		})
		expect(compare(current, old).every((c) => c.change === 'decreased')).toBe(true)
		const terms = (...factors: string[]) => [{ factors, via: '' }]
		expect(compareTerms(terms('a'), terms('b'))).toBe('incomparable')
		expect(compareTerms(terms('a', 'log(a)'), terms('a', 'a'))).toBe('increased')
	})

	it('ignores line shifts in comparisons', async () => {
		const source = 'class Editor { f(){while (ready()) external()} }'
		expect(compare(await analyze(source), await analyze('\n' + source))).toEqual([])
	})

	it('reports added and removed methods and escapes source text in HTML', async () => {
		const old = await analyze('class Editor { old(){} }')
		const current = await analyze('class Editor { fresh(){ this["<script>"]() } }')
		expect(compare(old, current)).toEqual([
			{ name: 'fresh', change: 'added' },
			{ name: 'old', change: 'removed' },
		])
		expect(html(current)).toContain('&lt;script&gt;')
		expect(html(current)).toContain('data-name="fresh ' + editorPath.toLowerCase() + '"')
	})

	it('rejects malformed input rather than analyzing a recovered tree', async () => {
		await expect(analyze('class Editor { foo(')).rejects.toThrow()
	})

	it('charges a growing row search but only sorts the disjoint rows once in total', async () => {
		const search = 'for(let i=rows.length-1;i>=0;i--) { if(rows[i][0]===shape) break }'
		const body = `
			@computed order(){return this.group(this.getCurrentPageShapes())}
			getCurrentPageShapes(){return []}
			group(shapes){
				const rows = []
				for (const shape of shapes) {
					${search}
					rows.push([shape])
				}
				for(const row of rows) row.sort()
				return rows
			}
		`
		const m = await fixture(body)
		expect(time(m.order.warm)).toBe('O(1)')
		expect(m.order.cold.time).toEqual([
			{ factors: ['page', 'page'], via: expect.stringContaining('group') },
		])
		const withoutSearch = await fixture(body.replace(search, ''))
		expect(format(withoutSearch.order.cold.time)).toBe('O(page × log(page))')
	})

	it('tracks per-record caches stored by key and flags dynamic shape hooks on a miss', async () => {
		const m = await fixture(`
			geometry(shape,key){
				if (!this.caches[key]) {
					this.caches[key] = this.store.createComputedCache('geometry', s=>this.util.getGeometry(s))
				}
				return this.caches[key].get(shape.id)
			}
		`)
		expect(time(m.geometry.warm)).toBe('O(1)')
		expect(time(m.geometry.cold)).toBe('?')
		expect(m.geometry.cold.unknown.join()).toContain('getGeometry')
	})

	it('separates selection cache construction from repeated ancestor lookups', async () => {
		const m = await fixture(`
			getSelectedShapeIds(){ return [] }
			@computed selected(){ return new Set(this.getSelectedShapeIds()) }
			walk(parent, test){ return test(parent) || this.walk(parent.parentId, test) }
			lookup(shape){ const ids = this.selected(); return this.walk(shape, p=>ids.has(p.id)) }
			scan(shape){ const ids = this.getSelectedShapeIds(); return this.walk(shape, p=>ids.includes(p.id)) }
		`)
		expect(time(m.lookup.warm)).toBe('O(depth)')
		expect(time(m.lookup.cold)).toBe('O(depth + selected)')
		expect(time(m.scan.warm)).toBe('O(depth × selected)')
	})

	it('keeps caller work on cached collections and distinguishes optional inputs from omitted arguments', async () => {
		const m = await fixture(`
			items(xs=[]){ return xs.map(x=>x) }
			empty(){ return this.items() }
			cache(xs){ return this.store.createComputedCache('copy', () => xs.slice()) }
			read(xs){ return this.cache(xs).get('id').map(x=>x) }
		`)
		expect(time(m.items.cold)).toBe('O(xs)')
		expect(time(m.empty.cold)).toBe('O(1)')
		expect(time(m.read.warm)).toBe('O(xs)')
	})

	it('tracks collection growth in callbacks and flags nested accumulation', async () => {
		const m = await fixture(`
			scan(xs){ const out=[]; xs.forEach(x=>{out.push(x); out.includes(x)}) }
			nested(xs,ys){ const out=[]; for(const x of xs) for(const y of ys) out.push(y); out.sort() }
		`)
		expect(time(m.scan.cold)).toBe('O(xs^2)')
		expect(m.nested.cold.unknown.join()).toContain('Nested collection growth')
	})

	it('counts a page traversal once and keeps subtree traversals relative to their root', async () => {
		const m = await fixture(`
			getCurrentPageId() { return 'page:one' }
			getSortedChildIdsForParent(id) { return [] }
			visitDescendants(id, visit) {
				for (const child of this.getSortedChildIdsForParent(id)) {
					visit(child)
					this.visitDescendants(child, visit)
				}
			}
			page(xs) {
				const root = this.getCurrentPageId()
				this.visitDescendants(root, () => xs.includes(root))
			}
			subtree(id, xs) { this.visitDescendants(id, () => xs.includes(id)) }
		`)
		expect(time(m.page.cold)).toBe('O(page × xs)')
		expect(time(m.subtree.cold)).toBe('O(descendants × xs)')
	})

	it('preserves collection size through iterators and charges materialization', async () => {
		const m = await fixture(`
			keysOnly(xs) { return xs.keys() }
			copy(xs) { return Array.from(xs.keys()) }
			consume(xs, ys) { for (const value of xs.values()) ys.includes(value) }
		`)
		expect(time(m.keysOnly.cold)).toBe('O(1)')
		expect(time(m.copy.cold)).toBe('O(xs)')
		expect(format(m.copy.cold.entries)).toBe('O(xs)')
		expect(time(m.consume.cold)).toBe('O(xs × ys)')
	})

	it('uses editor dimensions for selection, hierarchy, cache lookups and page collections', async () => {
		const methods = await analyze(workspaceFiles(), {
			names: [
				'getShape',
				'getShapePageTransform',
				'getCurrentPageShapes',
				'getCurrentPageShapesSorted',
				'getCurrentPageShapeIdsSorted',
				'getShapePageBounds',
			],
		})
		const m = Object.fromEntries(methods.map((method) => [method.name, method]))
		expect(time(m.getShape.cold)).toBe('O(1)')
		expect(time(m.getShapePageTransform.warm)).toBe('O(1)')
		expect(time(m.getShapePageTransform.cold)).toBe('O(depth)')
		expect(format(m.getShapePageBounds.cold.time)).toBe('O(depth + vertices)')
		expect(time(m.getCurrentPageShapes.cold)).toBe('O(page)')
		expect(time(m.getCurrentPageShapesSorted.cold)).toBe('O(page)')
		expect(format(m.getCurrentPageShapes.cold.entries)).toBe('O(page)')
		expect(time(m.getCurrentPageShapeIdsSorted.cold)).toBe('O(page × log(page))')
	}, 15000)
})

describe('workspace helpers', () => {
	const helper = 'packages/utils/src/scan.ts'
	const files = {
		[editorPath]: `
			import { lookup as scan } from '@tldraw/utils'
			import { lookup as local } from './other'
			class Editor {
				search(selected, removed) { return selected.filter(id => scan(removed, id)) }
				other(xs) { return local(xs) }
				@computed cached() { return this.search(this.getSelectedShapeIds(),this.getCurrentPageShapeIds()) }
				getSelectedShapeIds() { return [] }
				getCurrentPageShapeIds() { return [] }
			}`,
		'packages/utils/src/index.ts': "export { lookup } from './scan'",
		[helper]: `
			export function lookup(items: string[], id: string): boolean
			export function lookup(items, id) { return contains(items, id) }
			const contains = (values, id) => values.includes(id)
		`,
		'packages/editor/src/lib/editor/other.ts': 'export function lookup(items) {return items[0]}',
	}

	it('resolves re-exports, overloads, aliases and transitive arrows using caller dimensions', async () => {
		const results = await analyze(files, { includeHelpers: true })
		const byId = new Map(results.map((m) => [m.id, m]))
		const search = byId.get('search')!
		expect(time(search.cold)).toBe('O(removed × selected)')
		expect(search.cold.time[0].via).toContain(helper)
		expect(search.dependencies).toEqual([helper + '#lookup'])
		expect(time(byId.get(helper + '#lookup')!.cold)).toBe('O(items)')
		expect(time(byId.get(helper + '#contains')!.cold)).toBe('O(values)')
		expect(time(byId.get('other')!.cold)).toBe('O(1)')
		expect(time(byId.get('cached')!.warm)).toBe('O(1)')
		expect(time(byId.get('cached')!.cold)).toBe('O(page × selected)')
		expect(html(results)).toContain('href="#' + encodeURIComponent(helper + '#lookup') + '"')
	})

	it('reports a helper-only change in the helper and its unchanged callers', async () => {
		const before = await analyze(
			{ ...files, [helper]: files[helper].replace('values.includes(id)', 'values[0] === id') },
			{ includeHelpers: true }
		)
		const after = await analyze(files, { includeHelpers: true })
		const changes = compare(before, after)
		expect(
			changes
				.filter((c) => c.change === 'increased' && 'mode' in c && c.mode === 'cold')
				.map((c) => c.name)
				.sort()
		).toEqual(['cached', 'search', helper + '#lookup', helper + '#contains'].sort())
		expect(changes.some((c) => c.name === 'other')).toBe(false)
	})

	it('keeps missing workspace imports unresolved even when the checkout has the module', async () => {
		const [m] = await analyze({
			[editorPath]:
				"import { compact } from '@tldraw/utils'; class Editor { run(xs){return compact(xs)} }",
		})
		expect(m.dependencies).toEqual([])
		expect(time(m.cold)).toBe('?')
	})

	it('follows concrete instance and static methods and leaves abstract dispatch open', async () => {
		const results = await analyze(
			{
				[editorPath]: `import { Geometry, Dynamic } from './geometry'
				class Editor {
					points(g: Geometry, xs) { return g.transform(xs) }
					dynamic(g: Dynamic, xs) { return g.transform(xs) }
				}`,
				'packages/editor/src/lib/editor/geometry.ts': `
				export class Geometry {
					transform(xs) { return Geometry.transform(xs) }
					static transform(points) { return points.map(x=>x) }
				}
				export abstract class Dynamic { abstract transform(xs: number[]): number[] }
			`,
			},
			{ includeHelpers: true }
		)
		const m = Object.fromEntries(results.map((r) => [r.name, r]))
		expect(time(m.points.cold)).toBe('O(xs)')
		expect(format(m.points.cold.entries)).toBe('O(xs)')
		expect(time(m['Geometry.transform'].cold)).toBe('O(points)')
		expect(time(m['Geometry.prototype.transform'].cold)).toBe('O(xs)')
		expect(time(m.dynamic.cold)).toBe('?')
	})
})
