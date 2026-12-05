import {
	caseKey,
	metrics,
	parseHistory,
	sizes,
	workloads,
	type Details,
	type Metric,
	type Run,
	type Workload,
} from '../../../../../internal/shared/perf'

const byId = (id: string) => document.getElementById(id)!
const select = (id: string) => byId(id) as HTMLSelectElement
const machine = select('machine'),
	run = select('run'),
	compare = select('compare'),
	metric = select('metric'),
	size = select('size')
const details = byId('details') as HTMLDetailsElement
const params = new URLSearchParams(location.search)
const scenarios = Object.keys(workloads) as Workload[]
const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 })
const date = (r: Run) => r.date.slice(0, 10)
const machineKey = (r: Run) => r.machineId ?? 'legacy-' + r.machine
const machineLabel = (r: Run) => r.machine + ' · ' + (r.machineId?.slice(0, 8) ?? 'CPU only')
const label = (r: Run) =>
	date(r) +
	' ' +
	r.date.slice(11, 16) +
	' UTC · ' +
	(machine.value ? '' : machineLabel(r) + ' · ') +
	r.revision.slice(0, 8)
const base = '/perf/data/'
let allRuns: Run[] = []
let runs: Run[] = []
let historyView = params.get('view') === 'history'
const cache = new Map<string, Promise<Details>>()

function options(el: HTMLSelectElement, choices: [string, string][], value: string | null) {
	el.replaceChildren(...choices.map(([id, name]) => new Option(name, id)))
	if (value !== null && choices.some(([id]) => id === value)) el.value = value
}
function row(parent: HTMLElement, values: string[], heading = false) {
	const tr = document.createElement('tr')
	for (const value of values) {
		const cell = document.createElement(heading ? 'th' : 'td')
		cell.textContent = value
		tr.append(cell)
	}
	parent.append(tr)
}
async function fetchJson(key: string) {
	// Keep this standalone entry independent of the SDK and its version registration.
	// eslint-disable-next-line tldraw/no-restricted-properties
	const response = await window.fetch(base + key, {
		credentials: 'omit',
		referrerPolicy: 'strict-origin-when-cross-origin',
	})
	if (key === 'history.json' && response.status === 404) return { version: 1, runs: [] }
	if (!response.ok) throw Error('Benchmark request failed')
	return response.json()
}
function current() {
	return runs.find((r) => r.id === run.value)!
}
function sameEnvironment(a: Run, b: Run) {
	return (
		a.machineId !== undefined &&
		a.machineId === b.machineId &&
		a.machine === b.machine &&
		a.cores === b.cores &&
		a.memory === b.memory &&
		a.os === b.os &&
		a.chrome === b.chrome &&
		a.viewport === b.viewport &&
		Math.abs(a.budget / b.budget - 1) < 0.1
	)
}
function filterRuns(key: string) {
	return key ? allRuns.filter((r) => machineKey(r) === key) : allRuns
}
function setRuns(preferred: string | null, comparison: string | null) {
	runs = filterRuns(machine.value)
	options(
		run,
		runs.map((r) => [r.id, label(r)]),
		preferred
	)
	setComparison(
		run.value === preferred && (!comparison || runs.some((r) => r.id === comparison))
			? comparison
			: null
	)
}
function setComparison(preferred?: string | null) {
	const active = current()
	const others = runs.filter((r) => r !== active)
	const previous = others.find((r) => r.date < active.date && sameEnvironment(active, r))
	options(
		compare,
		[['', 'No comparison'], ...others.map((r): [string, string] => [r.id, label(r)])],
		preferred ?? previous?.id ?? ''
	)
}

function chart(scenario: Workload, active: Run, m: Metric, budget: boolean) {
	const article = document.createElement('article')
	const title = document.createElement('h3')
	title.dataset.tool = scenario
	title.textContent = workloads[scenario]
	article.append(title)
	const points = historyView
		? [...runs].reverse().map((r) => ({ r, n: Number(size.value), label: date(r) }))
		: sizes.map((n) => ({ r: active, n, label: fmt(n) }))
	const value = (i: number, open: boolean) =>
		points[i].r.results[caseKey(scenario, points[i].n, open)][m]
	const max = Math.max(
		1,
		budget ? active.budget : 0,
		...points.flatMap((p) =>
			scenarios.flatMap((s) => [false, true].map((open) => p.r.results[caseKey(s, p.n, open)][m]))
		)
	)
	const magnitude = 10 ** Math.floor(Math.log10(max / 4))
	const top = 4 * magnitude * [1, 2, 2.5, 5, 10].find((step) => 4 * magnitude * step >= max)!
	const x = (i: number) => (points.length === 1 ? 244 : 52 + (384 * i) / (points.length - 1))
	const y = (v: number) => 172 - (v / top) * 148
	const caption = document.createElement('p')
	caption.setAttribute('aria-live', 'polite')
	const describe = (i: number) => {
		caption.textContent =
			(historyView ? label(points[i].r) : points[i].label + ' shapes') +
			' · Closed ' +
			fmt(value(i, false)) +
			' · Open ' +
			fmt(value(i, true))
	}
	const initial = historyView ? points.findIndex((p) => p.r === active) : points.length - 1
	describe(initial)
	article.append(caption)
	const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
	svg.setAttribute('viewBox', '0 0 464 209')
	svg.setAttribute('aria-label', workloads[scenario] + ' · ' + metrics[m])
	function draw(tag: string, attrs: Record<string, string | number>) {
		const element = document.createElementNS('http://www.w3.org/2000/svg', tag)
		for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, String(value))
		svg.append(element)
		return element
	}
	for (let i = 0; i <= 4; i++) {
		const v = (top * i) / 4
		draw('path', { stroke: 'var(--grid)', d: 'M42 ' + y(v) + 'H448' })
		draw('text', { x: 35, y: y(v) + 4, 'text-anchor': 'end' }).textContent = fmt(v)
	}
	if (budget)
		draw('path', {
			stroke: 'var(--muted)',
			'stroke-dasharray': '5 5',
			d: 'M42 ' + y(active.budget) + 'H448',
		})
	for (const open of [false, true]) {
		const color = open ? 'var(--orange)' : 'var(--blue)'
		draw('polyline', {
			fill: 'none',
			stroke: color,
			'stroke-width': 2.6,
			'stroke-dasharray': open ? '3 4' : 'none',
			points: points.map((_, i) => x(i) + ',' + y(value(i, open))).join(' '),
		})
		points.forEach((_, i) =>
			draw('circle', {
				cx: x(i),
				cy: y(value(i, open)),
				r: open ? 3 : 5,
				fill: color,
				stroke: 'var(--panel)',
				'stroke-width': 1,
			})
		)
	}
	points.forEach((p, i) => {
		if (!historyView || i === 0 || i === points.length - 1)
			draw('text', { 'text-anchor': 'middle', x: x(i), y: 198 }).textContent = p.label
	})
	svg.setAttribute('tabindex', '0')
	let cursor = initial
	const guide = document.createElementNS('http://www.w3.org/2000/svg', 'path')
	guide.setAttribute('stroke', 'var(--muted)')
	guide.setAttribute('opacity', '0.45')
	svg.prepend(guide)
	const inspect = (i: number) => {
		cursor = Math.max(0, Math.min(points.length - 1, i))
		guide.setAttribute('d', 'M' + x(cursor) + ' 22V172')
		describe(cursor)
	}
	svg.onpointermove = (e) =>
		inspect(
			Math.round(
				((((e.clientX - svg.getBoundingClientRect().left) / svg.getBoundingClientRect().width) *
					464 -
					52) /
					384) *
					(points.length - 1)
			)
		)
	svg.onpointerleave = () => {
		inspect(initial)
		guide.removeAttribute('d')
	}
	svg.onkeydown = (e) => {
		if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
			e.preventDefault()
			inspect(cursor + (e.key === 'ArrowLeft' ? -1 : 1))
		}
	}
	article.append(svg)
	return article
}

async function renderSamples() {
	if (!details.open) return
	const active = current(),
		m = metric.value as Metric
	const container = byId('samples')
	container.textContent = 'Loading measurements…'
	try {
		if (!cache.has(active.id)) cache.set(active.id, fetchJson('runs/' + active.id + '.json'))
		const samplesByCase = await cache.get(active.id)!
		if (current() !== active || metric.value !== m) return
		const table = document.createElement('table')
		row(
			table,
			[
				'Interaction',
				'Shapes',
				'Minimap',
				...Array.from({ length: active.repetitions }, (_, i) => 'Run ' + (i + 1)),
			],
			true
		)
		for (const s of scenarios)
			for (const n of sizes)
				for (const open of [false, true]) {
					const samples = samplesByCase[caseKey(s, n, open)]
					if (samples.length !== active.repetitions || samples.some((v) => !Number.isFinite(v[m])))
						throw Error('Invalid samples')
					row(table, [
						workloads[s],
						fmt(n),
						open ? 'Open' : 'Closed',
						...samples.map((v) => fmt(v[m])),
					])
				}
		container.replaceChildren(table)
	} catch {
		cache.delete(active.id)
		if (current() === active && metric.value === m)
			container.textContent = 'Could not load measurements. Close and reopen to retry.'
	}
}
function render() {
	const active = current(),
		other = runs.find((r) => r.id === compare.value),
		m = metric.value as Metric
	const budget = ['p50', 'p95', 'p99'].includes(m)
	byId('environment').textContent = [
		machineLabel(active),
		active.cores && active.cores + ' logical CPUs',
		active.memory && fmt(active.memory / 2 ** 30) + ' GiB RAM',
		active.os,
		'Chrome ' + active.chrome,
		active.viewport,
		active.repetitions + ' repetitions per case',
	]
		.filter(Boolean)
		.join('  ·  ')
	const warning = byId('warning')
	warning.hidden = !(
		(other && !sameEnvironment(active, other)) ||
		(historyView && runs.some((r) => r !== active && !sameEnvironment(active, r)))
	)
	warning.textContent =
		'These runs may use different environments. Hardware, browser and refresh rate changes can affect the comparison.'
	for (const id of ['history', 'sizes'])
		byId(id).setAttribute('aria-pressed', String(historyView === (id === 'history')))
	byId('size-label').hidden = !historyView
	byId('budget').hidden = !budget
	byId('budget').textContent = fmt(active.budget) + ' ms idle interval'
	byId('chart-title').textContent = metrics[m] + (historyView ? ' over time' : ' by board size')
	byId('comparison-note').hidden = !other
	byId('charts').replaceChildren(...scenarios.map((s) => chart(s, active, m, budget)))
	const link = byId('commit') as HTMLAnchorElement
	link.href = 'https://github.com/tldraw/tldraw/commit/' + active.revision
	link.textContent = active.revision.slice(0, 8) + ' ↗'
	const columns = byId('columns'),
		rows = byId('rows')
	columns.replaceChildren()
	rows.replaceChildren()
	row(
		columns,
		[
			'Interaction',
			'Shapes',
			'Minimap',
			...(other ? ['Reference', 'Selected', 'Change'] : [metrics[m]]),
		],
		true
	)
	for (const s of scenarios)
		for (const n of sizes)
			for (const open of [false, true]) {
				const key = caseKey(s, n, open),
					v = active.results[key][m],
					prev = other?.results[key][m]
				const values = [workloads[s], fmt(n), open ? 'Open' : 'Closed']
				if (prev !== undefined) {
					const diff = v - prev
					values.push(
						fmt(prev),
						fmt(v),
						(diff > 0 ? '+' : '') +
							fmt(diff) +
							(m === 'missedPct' ? ' pp' : prev ? ' (' + fmt((diff / prev) * 100) + '%)' : '')
					)
				} else values.push(fmt(v))
				row(rows, values)
			}
	const query = new URLSearchParams({
		machine: machine.value,
		run: active.id,
		compare: compare.value,
		metric: m,
		view: historyView ? 'history' : 'sizes',
		size: size.value,
	})
	// Reloading a plain /perf should still show the latest run until a selection is made.
	if (!byId('dashboard').hidden) history.replaceState(null, '', '?' + query + location.hash)
	void renderSamples()
}
async function load() {
	byId('retry').hidden = true
	byId('status').textContent = 'Loading benchmark history…'
	try {
		allRuns = parseHistory(await fetchJson('history.json')).runs.reverse()
		const selected =
			params.get('machine') ??
			(params.has('run') || params.has('compare') || !allRuns.length ? '' : machineKey(allRuns[0]))
		const matching = filterRuns(selected)
		const missing = ['run', 'compare'].some((key) => {
			const id = params.get(key)
			return id && !matching.some((r) => r.id === id)
		})
		if (missing || (selected && !matching.length)) {
			const latest = document.createElement('a')
			latest.href = '/perf'
			latest.textContent = 'View the latest run'
			byId('status').replaceChildren('A linked run is unavailable. ', latest)
			byId('retry').hidden = false
			return
		}
		if (!allRuns.length) {
			byId('retry').hidden = false
			byId('status').textContent = 'No benchmark runs have been published yet.'
			return
		}
		const machines = new Map(allRuns.map((r) => [machineKey(r), machineLabel(r)]))
		options(machine, [['', 'All machines'], ...machines], selected)
		setRuns(params.get('run'), params.get('compare'))
		options(metric, Object.entries(metrics), params.get('metric'))
		options(
			size,
			sizes.map((n) => [String(n), fmt(n)]),
			params.get('size') ?? '3500'
		)
		render()
		byId('dashboard').hidden = false
		byId('status').hidden = true
	} catch {
		byId('status').textContent = 'Benchmark history is unavailable. Please try again.'
		byId('retry').hidden = false
	}
}
machine.onchange = () => {
	setRuns(run.value, compare.value)
	render()
}
run.onchange = () => {
	setComparison()
	render()
}
compare.onchange = metric.onchange = size.onchange = render
byId('sizes').onclick = () => {
	historyView = false
	render()
}
byId('history').onclick = () => {
	historyView = true
	render()
}
details.ontoggle = () => void renderSamples()
byId('retry').onclick = () => void load()
void load()
