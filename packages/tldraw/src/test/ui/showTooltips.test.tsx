import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { getUserPreferences, setUserPreferences } from '@tldraw/editor'
import { Tldraw } from '../../lib/Tldraw'
import { TldrawUiButton } from '../../lib/ui/components/primitives/Button/TldrawUiButton'
import { TldrawUiTooltip } from '../../lib/ui/components/primitives/TldrawUiTooltip'
import { renderTldrawComponentWithEditor } from '../testutils/renderTldrawComponent'

async function setup() {
	return renderTldrawComponentWithEditor(
		(onMount) => (
			<Tldraw onMount={onMount}>
				<TldrawUiTooltip content="Tip text" delayDuration={0}>
					<button data-testid="with-tooltip">hover me</button>
				</TldrawUiTooltip>
				<TldrawUiTooltip content="Info text" delayDuration={0} informative>
					<button data-testid="informative">info</button>
				</TldrawUiTooltip>
				<TldrawUiButton type="icon" title="Button title" data-testid="with-title">
					x
				</TldrawUiButton>
			</Tldraw>
		),
		{ waitForPatterns: false }
	)
}

// The preference lives in the user preferences shared by every editor in this file.
afterEach(() => {
	const { id } = getUserPreferences()
	act(() => setUserPreferences({ id }))
})

describe('the showTooltips preference', () => {
	it('shows tooltips and native titles by default', async () => {
		const { editor } = await setup()
		expect(editor.user.getShowTooltips()).toBe(true)

		expect(screen.getByTestId('with-title').getAttribute('title')).toBe('Button title')

		fireEvent.pointerMove(screen.getByTestId('with-tooltip'), { pointerType: 'mouse' })
		await waitFor(() => expect(screen.queryAllByText('Tip text').length).toBeGreaterThan(0))
	})

	it('hides tooltips and native titles when turned off', async () => {
		const { editor } = await setup()
		act(() => editor.user.updateUserPreferences({ showTooltips: false }))

		const button = screen.getByTestId('with-title')
		expect(button.hasAttribute('title')).toBe(false)
		expect(button.getAttribute('aria-label')).toBe('Button title')

		fireEvent.pointerMove(screen.getByTestId('with-tooltip'), { pointerType: 'mouse' })
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 50))
		})
		expect(screen.queryAllByText('Tip text')).toEqual([])
	})

	it('hides a tooltip that is showing when the preference is turned off', async () => {
		const { editor } = await setup()

		fireEvent.pointerMove(screen.getByTestId('with-tooltip'), { pointerType: 'mouse' })
		await waitFor(() => expect(screen.queryAllByText('Tip text').length).toBeGreaterThan(0))

		act(() => editor.user.updateUserPreferences({ showTooltips: false }))
		await waitFor(() => expect(screen.queryAllByText('Tip text')).toEqual([]))
	})

	it('still shows informative tooltips when turned off', async () => {
		const { editor } = await setup()
		act(() => editor.user.updateUserPreferences({ showTooltips: false }))

		fireEvent.pointerMove(screen.getByTestId('informative'), { pointerType: 'mouse' })
		await waitFor(() => expect(screen.queryAllByText('Info text').length).toBeGreaterThan(0))
	})

	it('leaves no native title anywhere in the default UI when turned off', async () => {
		const { editor } = await setup()
		expect(document.querySelectorAll('[title]').length).toBeGreaterThan(0)

		act(() => editor.user.updateUserPreferences({ showTooltips: false }))
		expect([...document.querySelectorAll('[title]')].map((el) => el.outerHTML)).toEqual([])
	})
})
