import { expect, type Page } from '@playwright/test'
import { type Editor } from 'tldraw'
import test from '../fixtures/fixtures'
import { pasteWithKeyboard, waitForClipboardType } from '../shared-e2e'

declare const editor: Editor

async function copyShapes(page: Page) {
	await page.evaluate(() => navigator.clipboard.writeText(''))
	await page.keyboard.press('ControlOrMeta+c')
	await waitForClipboardType(page, 'text/html')
}

async function getLog(page: Page) {
	return page.evaluate(() => (window as any).__tldraw_clipboard_log)
}

test.describe('clipboard event callbacks', () => {
	test.beforeEach(async ({ page, context }) => {
		await context.grantPermissions(['clipboard-read', 'clipboard-write'])
		await page.goto('http://localhost:5420/clipboard-events/full')
		await page.waitForSelector('.tl-canvas')
		await page.evaluate(() => {
			editor.user.updateUserPreferences({ animationSpeed: 0 })
		})
	})

	test.beforeEach(async ({ page }) => {
		await page.evaluate(() => {
			editor.selectAll().deleteShapes(editor.getSelectedShapeIds())
			;(window as any).__tldraw_clipboard_log = []
			;(window as any).__tldraw_clipboard_state.disableCopy = false
			;(window as any).__tldraw_clipboard_state.disablePaste = false
			;(window as any).__tldraw_clipboard_state.filterRedOnCopy = false
			;(window as any).__tldraw_clipboard_state.filterRedOnPaste = false
			;(window as any).__tldraw_clipboard_state.handleRawPaste = false
		})

		await page.evaluate(() => {
			editor.createShapes([{ type: 'geo', x: 100, y: 100, props: { w: 100, h: 100 } }])
			editor.selectAll()
		})
		await page.locator('.tl-container').focus()
	})

	test('onBeforeCopyToClipboard runs on keyboard copy', async ({ page }) => {
		await page.keyboard.press('ControlOrMeta+c')

		await expect
			.poll(() => getLog(page))
			.toMatchObject([{ action: 'copy', source: 'native', prevented: false }])
	})

	test('onBeforeCopyToClipboard runs on keyboard cut', async ({ page }) => {
		await page.keyboard.press('ControlOrMeta+x')

		await expect
			.poll(() => getLog(page))
			.toMatchObject([{ action: 'cut', source: 'native', prevented: false }])
	})

	test('onBeforePasteFromClipboard runs on keyboard paste', async ({ page }) => {
		await copyShapes(page)

		await page.keyboard.press('ControlOrMeta+v')

		await expect
			.poll(() => getLog(page))
			.toContainEqual({ action: 'paste', source: 'native-event', prevented: false })
	})

	test('onBeforeCopyToClipboard can block copy', async ({ page }) => {
		await page.evaluate(() => {
			;(window as any).__tldraw_clipboard_state.disableCopy = true
		})

		await page.keyboard.press('ControlOrMeta+c')

		await expect
			.poll(() => getLog(page))
			.toMatchObject([{ action: 'copy', source: 'native', prevented: true }])
	})

	test('onBeforePasteFromClipboard can block paste', async ({ page }) => {
		// Copy normally first
		await copyShapes(page)

		// Now block paste
		await page.evaluate(() => {
			;(window as any).__tldraw_clipboard_state.disablePaste = true
			;(window as any).__tldraw_clipboard_log = []
		})

		await page.keyboard.press('ControlOrMeta+v')

		await expect
			.poll(() => getLog(page))
			.toContainEqual({ action: 'paste', source: 'native-event', prevented: true })

		const shapeCount = await page.evaluate(() => editor.getCurrentPageShapes().length)
		expect(shapeCount).toBe(1)
	})

	test('onBeforeCopyToClipboard can block cut', async ({ page }) => {
		await page.evaluate(() => {
			;(window as any).__tldraw_clipboard_state.disableCopy = true
		})

		await page.keyboard.press('ControlOrMeta+x')

		await expect
			.poll(() => getLog(page))
			.toMatchObject([{ action: 'cut', source: 'native', prevented: true }])

		const shapeCount = await page.evaluate(() => editor.getCurrentPageShapes().length)
		expect(shapeCount).toBe(1)
	})

	test('onBeforeCopyToClipboard can filter shapes from copy', async ({ page }) => {
		// Create a red shape and a blue shape
		await page.evaluate(() => {
			editor.selectAll().deleteShapes(editor.getSelectedShapeIds())
			editor.createShapes([
				{ type: 'geo', x: 100, y: 100, props: { w: 100, h: 100, color: 'red' } },
				{ type: 'geo', x: 300, y: 100, props: { w: 100, h: 100, color: 'blue' } },
			])
			editor.selectAll()
			;(window as any).__tldraw_clipboard_log = []
			;(window as any).__tldraw_clipboard_state.filterRedOnCopy = true
		})

		// Copy (should filter out the red shape)
		await copyShapes(page)

		// Delete all shapes, then paste
		await page.evaluate(() => {
			editor.selectAll().deleteShapes(editor.getSelectedShapeIds())
		})

		await page.keyboard.press('ControlOrMeta+v')

		// Only the blue shape should have been pasted
		await expect
			.poll(() => page.evaluate(() => editor.getCurrentPageShapes()))
			.toMatchObject([{ type: 'geo', props: { color: 'blue' } }])

		const log = await getLog(page)
		const filterEntry = log.find((e: any) => e.action === 'filter-copy')
		expect(filterEntry).toMatchObject({
			action: 'filter-copy',
			detail: 'kept 1/2 shapes',
		})
	})

	test('onBeforePasteFromClipboard can filter shapes on paste', async ({ page }) => {
		// Create a red shape and a blue shape, then copy them normally
		await page.evaluate(() => {
			editor.selectAll().deleteShapes(editor.getSelectedShapeIds())
			editor.createShapes([
				{ type: 'geo', x: 100, y: 100, props: { w: 100, h: 100, color: 'red' } },
				{ type: 'geo', x: 300, y: 100, props: { w: 100, h: 100, color: 'blue' } },
			])
			editor.selectAll()
			;(window as any).__tldraw_clipboard_log = []
		})

		// Copy both shapes normally
		await copyShapes(page)

		// Enable paste filter and delete all shapes
		await page.evaluate(() => {
			;(window as any).__tldraw_clipboard_state.filterRedOnPaste = true
			;(window as any).__tldraw_clipboard_log = []
			editor.selectAll().deleteShapes(editor.getSelectedShapeIds())
		})

		// Paste (should filter out the red shape on the paste side)
		await page.keyboard.press('ControlOrMeta+v')

		await expect
			.poll(() => page.evaluate(() => editor.getCurrentPageShapes()))
			.toMatchObject([{ type: 'geo', props: { color: 'blue' } }])

		const log = await getLog(page)
		const filterEntry = log.find((e: any) => e.action === 'filter-paste')
		expect(filterEntry).toMatchObject({
			action: 'filter-paste',
			detail: 'kept 1/2 shapes',
		})
	})

	test('onClipboardPasteRaw runs before parsed paste and can take over (keyboard)', async ({
		page,
	}) => {
		await page.evaluate(() => {
			;(window as any).__tldraw_clipboard_state.handleRawPaste = true
			;(window as any).__tldraw_clipboard_log = []
		})

		await copyShapes(page)

		await pasteWithKeyboard(page, { expectClipboardRead: false })

		const log = await getLog(page)
		const rawEntry = log.find((e: any) => e.action === 'raw-paste')
		expect(rawEntry).toMatchObject({ source: 'native-event' })
		expect(rawEntry.detail).toContain('string')

		const parsedPaste = log.find((e: any) => e.action === 'paste' && e.source === 'native-event')
		expect(parsedPaste).toBeUndefined()

		const shapeCount = await page.evaluate(() => editor.getCurrentPageShapes().length)
		expect(shapeCount).toBe(1)
	})
})
