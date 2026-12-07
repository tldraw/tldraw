import type { Method } from './analyze'
import { compareTerms, type Estimate, format } from './cost'

export const assumptions =
	'Editor estimates include resolved workspace helpers at the sizes supplied by the caller. Standalone estimates treat optional inputs as caller supplied. Calls that omit an argument use its default. The analyzer recognizes common collection operations by name and models some primitives directly, including indexed store reads and cache access. A question mark means unresolved calls, sizes or assumptions. Warm assumes clean cache hits. Cold charges each recomputation independently and can overcount shared dependencies. Indexed lookups and ID comparisons are treated as constant. Entries count modeled collection writes and copies. They exclude object sizes and engine internals and do not measure peak memory. These are heuristics. Dynamic dispatch, invalidation, side effects and deferred callbacks can add work even when no uncertainty is flagged.'

export function time(estimate: Estimate) {
	const known = format(estimate.time)
	if (!estimate.unknown.length) return known
	return known === 'O(1)' ? '?' : known + ' + ?'
}

export function summary(estimate: Estimate) {
	return { time: time(estimate), collectionEntries: format(estimate.entries) }
}

function reasons(estimate: Estimate) {
	return [...new Set(estimate.unknown.map((x) => x.replace(/L\d+\)$/, ')')))].sort()
}

const modes = ['warm', 'cold'] as const
export function compare(before: Method[], after: Method[]) {
	const previous = new Map(before.map((m) => [m.id, m]))
	const changes = []
	for (const method of after) {
		const old = previous.get(method.id)
		previous.delete(method.id)
		if (!old) {
			changes.push({ name: method.id, change: 'added' })
			continue
		}
		for (const mode of modes) {
			const a = old[mode]
			const b = method[mode]
			for (const metric of ['time', 'entries'] as const) {
				const change = compareTerms(a[metric], b[metric])
				if (change !== 'same')
					changes.push({
						name: method.id,
						mode,
						metric,
						change,
						before: metric === 'time' ? time(a) : format(a.entries),
						after: metric === 'time' ? time(b) : format(b.entries),
					})
			}
			const oldReasons = reasons(a)
			const newReasons = reasons(b)
			if (JSON.stringify(oldReasons) !== JSON.stringify(newReasons)) {
				changes.push({
					name: method.id,
					mode,
					metric: 'uncertainty',
					change: 'changed',
					before: oldReasons.join(', '),
					after: newReasons.join(', '),
				})
			}
		}
	}
	for (const name of previous.keys()) changes.push({ name, change: 'removed' })
	return changes
}

export type Changes = ReturnType<typeof compare>
export function describeChange(c: Changes[number]) {
	return 'mode' in c
		? `${c.name}  ${c.mode} ${c.metric} ${c.change}  ${c.before || 'none'} → ${c.after || 'none'}`
		: c.name + ' ' + c.change
}

export function details(estimate: Estimate) {
	return [
		...estimate.time.map((t) => format([t]) + ' via ' + t.via),
		'Collection entries ' + format(estimate.entries),
		...estimate.entries.map((t) => format([t]) + ' via ' + t.via),
		...estimate.unknown.map((u) => '? ' + u),
	]
}

function escape(text: string) {
	return text
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;')
}

export function html(methods: Method[], changes?: Changes) {
	const byId = new Map(methods.map((m) => [m.id, m]))
	const callers = new Map<string, string[]>()
	for (const method of methods) {
		for (const dependency of method.dependencies) {
			if (!callers.has(dependency)) callers.set(dependency, [])
			callers.get(dependency)!.push(method.id)
		}
	}
	function links(title: string, ids: string[]) {
		if (!ids.length) return ''
		const items = ids.map((id) => {
			const target = byId.get(id)
			if (!target) return '<li>' + escape(id) + '</li>'
			return `<li><a href="#${encodeURIComponent(id)}">${escape(id)}</a> · cold ${escape(time(target.cold))}</li>`
		})
		return `<details><summary>${title} (${ids.length})</summary><ul>${items.join('')}</ul></details>`
	}
	const rows = methods
		.map(
			(
				m
			) => `<article id="${escape(m.id)}" data-kind="${m.kind}" data-product="${m.cold.time.some((t) => t.factors.filter((f) => !f.startsWith('log(')).length >= 2)}" data-name="${escape((m.id + ' ' + m.file).toLowerCase())}" data-partial="${!!(m.cold.unknown.length || m.warm.unknown.length)}">
		<details><summary><b>${escape(m.name)}</b> <small>${escape(m.file)} L${m.line}${m.computed ? ' · @computed' : ''}</small>
		<span>Warm &nbsp; ${escape(time(m.warm))}</span><span>Cold &nbsp; ${escape(time(m.cold))}</span></summary>
		${links('Referenced methods and helpers', m.dependencies)}
		${links('Referenced by', callers.get(m.id) ?? [])}
		${modes.map((mode) => '<h3>' + (mode === 'cold' ? 'Cold' : 'Warm') + '</h3><pre>' + escape(details(m[mode]).join('\n')) + '</pre>').join('')}</details></article>`
		)
		.join('\n')
	return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
	<title>Editor cost estimates</title><style>
	body{max-width:1040px;margin:3rem auto;padding:0 1rem;color:#192b33;background:#fafbf9;font:16px/1.5 system-ui}
	h1{letter-spacing:-.04em}p{max-width:85ch}article{padding:12px 0;border-bottom:1px solid #d1dcd9}
	summary{cursor:pointer;overflow-wrap:anywhere}span{display:block;margin-left:1.2rem;color:#09645d}
	li{overflow-wrap:anywhere}a{color:#09645d}article:target{background:#eff7f4}small{color:#50626b}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#edf3f1;padding:1rem}
	input,select{font:inherit;max-width:100%;padding:6px}nav{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
	</style><h1>Editor cost estimates</h1><b>${methods.filter((m) => m.kind === 'method').length} Editor methods · ${methods.filter((m) => m.kind === 'helper').length} helpers</b><p>${escape(assumptions)}</p>
	<p>Dimensions count items. For example, page counts shapes on the current page, selected counts selected IDs, removed counts IDs passed to deselect, and depth counts ancestors. Expand a result for source lines and unresolved work. Follow a reference to see its standalone estimate. The caller already includes modeled work from that reference.</p>
	${changes ? '<h2>Changes in modeled work</h2><pre>' + escape(changes.map(describeChange).join('\n') || 'No changes') + '</pre>' : ''}
	<nav><input type="search" aria-label="Search names and files" placeholder="Search names and files"><select id="kind" aria-label="Type"><option value="">Methods and helpers</option><option value="method">Editor methods</option><option value="helper">Helpers</option></select><select id="coverage" aria-label="Coverage"><option value="">Any coverage</option><option value="true">Has uncertainties</option><option value="false">No flagged uncertainties</option></select><label><input id="products" type="checkbox"> Cold estimates with quadratic or higher products</label><output></output></nav>
	${rows}<script>
	function filter(){
		const q=document.querySelector('input').value.toLowerCase().trim(), mode=document.getElementById('coverage').value,kind=document.getElementById('kind').value
		let count=0
		for(const row of document.querySelectorAll('article')){
			row.hidden=(kind!==''&&row.dataset.kind!==kind)||!row.dataset.name.includes(q)||(mode!==''&&mode!==row.dataset.partial)||(document.getElementById('products').checked&&row.dataset.product!=='true')
			if(!row.hidden) count++
		}
		document.querySelector('output').textContent=count+' of ${methods.length} results'
	}
	function reveal(){
		const row=document.getElementById(decodeURIComponent(location.hash.slice(1)))
		if(!row || row.tagName!=='ARTICLE')return
		if(row.hidden){
			document.querySelector('input').value=''
			document.getElementById('kind').value=''
			document.getElementById('coverage').value=''
			document.getElementById('products').checked=false
			filter()
		}
		row.querySelector('details').open=true
		row.scrollIntoView()
	}
	document.addEventListener('input',filter);window.addEventListener('hashchange',reveal);filter();reveal()
	</script></html>`
}
