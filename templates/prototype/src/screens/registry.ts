import { ComponentType } from 'react'
import { Device } from '../devices'

export interface ScreenEntry {
	id: string
	name: string
	group: string
	device: Device
	/** Path from the template root, so an agent resolving a comment knows which file to change. */
	source: string
	load: () => Promise<{ default: ComponentType }>
}

// Add a screen: create a component in src/screens/, then add an entry here.
export const SCREENS: ScreenEntry[] = [
	{
		id: 'sign-in',
		name: 'Sign in',
		group: 'Account',
		device: 'desktop',
		source: 'src/screens/sign-in.tsx',
		load: () => import('./sign-in'),
	},
	{
		id: 'settings',
		name: 'Settings',
		group: 'Account',
		device: 'desktop',
		source: 'src/screens/settings.tsx',
		load: () => import('./settings'),
	},
	{
		id: 'dashboard',
		name: 'Dashboard',
		group: 'Product',
		device: 'desktop',
		source: 'src/screens/dashboard.tsx',
		load: () => import('./dashboard'),
	},
	{
		id: 'pricing',
		name: 'Pricing',
		group: 'Marketing',
		device: 'desktop',
		source: 'src/screens/pricing.tsx',
		load: () => import('./pricing'),
	},
	{
		id: 'onboarding',
		name: 'Onboarding',
		group: 'Mobile',
		device: 'mobile',
		source: 'src/screens/onboarding.tsx',
		load: () => import('./onboarding'),
	},
]

export function getScreen(id: string) {
	return SCREENS.find((screen) => screen.id === id)
}
