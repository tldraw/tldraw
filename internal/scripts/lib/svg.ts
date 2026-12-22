import { readFileSync } from 'fs'
import { join } from 'path'
import { optimize } from 'svgo'
import { nicelog } from './nicelog'

const mergedIconFooter = '</svg>'

export function optimizeAndMergeSvgs(
	icons: string[],
	sourceFolderPath: string,
	mergedIconName: string,
	mergedIconHeader: string
) {
	// Create the optimized SVGs
	const optimizedSvgs = icons.map((icon) => {
		const iconPath = join(sourceFolderPath, icon)
		const content = readFileSync(iconPath, 'utf8')
		const svg = optimize(content, { path: iconPath })
		return { fileName: icon, data: svg.data }
	})

	// Merge svgs into a single file
	const mergedSvgParts = [
		mergedIconHeader,
		'<style>',
		// in order to target individual icons with the URL hash, we need to hide all of them by
		// default...
		'svg > [id] { display: none; }',
		// ...then show the one that's targeted
		'svg > [id]:target { display: inline; }',
		'</style>',
	]
	for (const { fileName, data } of optimizedSvgs) {
		if (!data.startsWith(mergedIconHeader) || !data.endsWith(mergedIconFooter)) {
			nicelog('SVG does not match expected format for merging:', fileName)
			process.exit(1)
		}

		const id = fileName.replace('.svg', '')
		const svgContent = data.slice(mergedIconHeader.length, -mergedIconFooter.length)
		mergedSvgParts.push(`<g id="${id}">${svgContent}</g>`)
	}
	mergedSvgParts.push(mergedIconFooter)
	const mergedSvg = optimize(mergedSvgParts.join('\n')).data
	optimizedSvgs.push({ fileName: mergedIconName, data: mergedSvg })
	return optimizedSvgs
}
