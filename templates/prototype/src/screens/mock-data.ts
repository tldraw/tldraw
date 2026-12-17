// Screens read their data from here, never from a live backend. Replace these fixtures with a
// snapshot of production data (anonymised) on a schedule, and every screen stays realistic.

export const currentAccount = {
	name: 'Alex Rivera',
	email: 'alex@example.com',
	plan: 'Team',
	avatarColor: '#4465E9',
}

export const metrics = [
	{ label: 'Active users', value: '12,480', change: '+8.2%' },
	{ label: 'Conversion', value: '3.9%', change: '+0.4%' },
	{ label: 'Revenue', value: '$84.2k', change: '+12.1%' },
	{ label: 'Churn', value: '1.2%', change: '-0.3%' },
]

export const activity = [
	{ who: 'Priya', what: 'upgraded to Team', when: '2m ago' },
	{ who: 'Jonas', what: 'invited 4 teammates', when: '18m ago' },
	{ who: 'Mei', what: 'connected Slack', when: '1h ago' },
	{ who: 'Tomás', what: 'exported a report', when: '3h ago' },
]

export const weeklySeries = [32, 41, 38, 52, 49, 61, 58, 66, 72, 69, 81, 88]

export const plans = [
	{ name: 'Free', price: '$0', features: ['3 projects', 'Community support'] },
	{
		name: 'Team',
		price: '$12',
		features: ['Unlimited projects', 'Comments and review', 'Priority support'],
		featured: true,
	},
	{ name: 'Enterprise', price: 'Custom', features: ['SSO', 'Audit log', 'Dedicated support'] },
]

export const onboardingSteps = [
	{ title: 'Create your workspace', body: 'Name it after your team or project.' },
	{ title: 'Invite your team', body: 'Everyone gets the same canvas.' },
	{ title: 'Start your first board', body: 'Pick a template or start blank.' },
]
