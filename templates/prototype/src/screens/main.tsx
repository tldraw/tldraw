import { ComponentType, StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { getScreen } from './registry'
import './screens.css'

function Screen({ id }: { id: string }) {
	const [Component, setComponent] = useState<ComponentType | null>(null)
	const entry = getScreen(id)

	useEffect(() => {
		if (!entry) return
		entry.load().then((module) => setComponent(() => module.default))
	}, [entry])

	if (!entry) return <p className="screen-missing">No screen with id “{id}”.</p>
	return Component ? <Component /> : null
}

const id = new URLSearchParams(location.search).get('id') ?? ''

createRoot(document.getElementById('root') as HTMLElement).render(
	<StrictMode>
		<Screen id={id} />
	</StrictMode>
)
