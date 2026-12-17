import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { designBridge } from './design-bridge'

export default defineConfig({
	plugins: [react(), designBridge()],
	build: {
		rollupOptions: {
			input: {
				main: resolve(import.meta.dirname, 'index.html'),
				screen: resolve(import.meta.dirname, 'screen.html'),
			},
		},
	},
})
