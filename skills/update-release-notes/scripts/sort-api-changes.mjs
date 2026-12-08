#!/usr/bin/env node
// Reorders the `## API changes` list in release notes so 💥 breaking changes come
// first, then 🔜 deprecations, then everything else. The style guide asks for this
// order, but the notes are written by an agent that doesn't reliably follow it
// (v5.7.0 shipped with breaking changes scattered through the list).
//
// The sort is stable, so entries keep their relative order within each rank.
// Lists split by headings or paragraphs are sorted separately. An entry's indented
// continuation lines (code blocks, nested bullets) move with it.
//
// Usage: node sort-api-changes.mjs [--check] <file.mdx>...
// --check exits 1 and lists the files that need sorting, without writing.

import { readFileSync, writeFileSync } from 'node:fs'

const args = process.argv.slice(2)
const check = args.includes('--check')
const files = args.filter((a) => a !== '--check')

if (files.length === 0) {
	console.error('Usage: node sort-api-changes.mjs [--check] <file.mdx>...')
	process.exit(1)
}

function rank(item) {
	const first = item[0]
	if (first.startsWith('- 💥')) return 0
	if (first.startsWith('- 🔜')) return 1
	return 2
}

function sortItems(items) {
	return items
		.map((item, i) => ({ item, i }))
		.sort((a, b) => rank(a.item) - rank(b.item) || a.i - b.i)
		.map(({ item }) => item)
}

function sortApiChanges(source) {
	const lines = source.split('\n')
	const out = []
	let i = 0

	while (i < lines.length) {
		out.push(lines[i])
		if (!/^## API changes\s*$/.test(lines[i])) {
			i++
			continue
		}
		i++

		while (i < lines.length && !/^## /.test(lines[i])) {
			if (!lines[i].startsWith('- ')) {
				out.push(lines[i])
				i++
				continue
			}

			const runStart = i
			const items = []
			while (i < lines.length && lines[i].startsWith('- ')) {
				const item = [lines[i++]]
				// A blank line belongs to the entry only when indented content follows it.
				while (i < lines.length) {
					if (/^\s+\S/.test(lines[i])) {
						item.push(lines[i++])
						continue
					}
					if (lines[i] === '') {
						let j = i
						while (j < lines.length && lines[j] === '') j++
						if (j < lines.length && /^\s+\S/.test(lines[j])) {
							while (i < j) item.push(lines[i++])
							continue
						}
					}
					break
				}
				items.push(item)
				// Blank lines between two entries don't end the list.
				let j = i
				while (j < lines.length && lines[j] === '') j++
				if (j > i && j < lines.length && lines[j].startsWith('- ')) i = j
			}
			const sorted = sortItems(items)
			if (sorted.every((item, k) => item === items[k])) {
				out.push(...lines.slice(runStart, i))
				continue
			}
			// Separators are rebuilt after sorting: entries with indented content get a
			// blank line on each side, single-line entries stay packed together.
			sorted.forEach((item, k, sorted) => {
				if (k > 0 && (item.length > 1 || sorted[k - 1].length > 1)) out.push('')
				out.push(...item)
			})
		}
	}

	return out.join('\n')
}

let unsorted = 0
for (const file of files) {
	const before = readFileSync(file, 'utf8')
	const after = sortApiChanges(before)
	if (after === before) continue
	unsorted++
	if (check) {
		console.log(`${file}: API changes are not sorted`)
	} else {
		writeFileSync(file, after)
		console.log(`${file}: sorted API changes`)
	}
}

if (check && unsorted > 0) process.exit(1)
