import { useEffect, useState } from 'react'
import { TLComponents, Tldraw, track, useEditor } from 'tldraw'
import 'tldraw/tldraw.css'
import './toggling-shape-creation.css'

function ToggleShapeCreation() {
	const editor = useEditor()
	const [paused, setPaused] = useState(false)

	useEffect(() => {
		const timer = editor.timers.setInterval(() => setPaused((prev) => !prev), 5000)
		return () => editor.timers.clearInterval(timer)
	}, [editor])

	// [1]
	useEffect(() => {
		if (!paused) return
		return editor.registerPermissionHandler('create-shapes', () => false)
	}, [editor, paused])

	return null
}

// [2]
const ShapeCreationStatus = track(function ShapeCreationStatus() {
	const editor = useEditor()
	const canCreate = editor.can('create-shapes')

	return (
		<div className="tlui-menu shape-creation-status" role="status" data-allowed={canCreate}>
			{canCreate ? 'Shape creation is on' : 'Shape creation is off'}
		</div>
	)
})

const components: TLComponents = { TopPanel: ShapeCreationStatus }

export default function TogglingShapeCreationExample() {
	return (
		<div className="tldraw__editor">
			<Tldraw components={components}>
				<ToggleShapeCreation />
			</Tldraw>
		</div>
	)
}

/*
[1]
Shape creation is allowed by default. While paused, the effect registers a handler that
denies it. The returned function removes that handler, so React restores the default when
the pause ends or the component unmounts.

[2]
The label reads the same permission as the toolbar. Both update when the handler is added
or removed. Keeping the timer outside the top panel lets it keep running in focus mode.
*/
