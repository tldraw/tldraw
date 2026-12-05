import { createRoot } from 'react-dom/client'
import { App } from './App'
const system = window.matchMedia('(prefers-color-scheme: dark)')
function theme() {
	const saved = document.documentElement.dataset.theme
	const mode = saved === 'dark' || saved === 'light' ? saved : system.matches ? 'dark' : 'light'
	document.body.className = 'tl-container tl-theme__' + mode + ' tla-theme__' + mode
}
theme()
system.addEventListener('change', theme)
createRoot(document.getElementById('root')!).render(<App />)
