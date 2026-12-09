import { expect, type Page } from '@playwright/test'
import { type Editor } from 'tldraw'
import test from '../fixtures/fixtures'
import { clickMenu, pasteWithKeyboard, setup, waitForClipboardType, withMenu } from '../shared-e2e'

declare const editor: Editor

test.beforeEach(setup)

type PasteSource = 'keyboard' | 'main menu' | 'context menu'

async function paste(page: Page, source: PasteSource) {
	if (source === 'keyboard') {
		await page.keyboard.press('ControlOrMeta+v')
	} else if (source === 'main menu') {
		await clickMenu(page, 'main-menu.edit.paste')
	} else {
		await page.mouse.click(350, 350, { button: 'right' })
		await clickMenu(page, 'context-menu.paste')
	}
}

test.describe('copy and paste', () => {
	test.beforeEach(async ({ page }) => {
		// The previous test's clipboard can outlive its page and make the next copy look complete.
		await page.evaluate(async () => {
			await navigator.clipboard.writeText('')
			editor.createShape({
				type: 'geo',
				x: 100,
				y: 100,
				props: { w: 200, h: 120, color: 'blue', fill: 'solid' },
			})
			editor.selectAll()
		})
	})

	for (const source of ['keyboard', 'main menu', 'context menu'] as const) {
		test(`copies and pastes an editable shape via the ${source}`, async ({ page }) => {
			const original = await page.evaluate(() => editor.getOnlySelectedShape()!)
			if (source === 'keyboard') {
				await page.keyboard.press('ControlOrMeta+c')
			} else if (source === 'main menu') {
				await clickMenu(page, 'main-menu.edit.copy')
			} else {
				await page.mouse.click(150, 150, { button: 'right' })
				await clickMenu(page, 'context-menu.copy')
			}
			await waitForClipboardType(page, 'text/html')
			await paste(page, source)

			await expect.poll(() => page.evaluate(() => editor.getCurrentPageShapes().length)).toBe(2)
			const pasted = await page.evaluate(() => editor.getOnlySelectedShape())
			expect(pasted).toMatchObject({ type: 'geo', props: original.props })
			expect(pasted?.id).not.toBe(original.id)
		})
	}

	for (const source of ['keyboard', 'context menu'] as const) {
		test(`preserves PNG pixel density when pasting via the ${source}`, async ({ page }) => {
			await page.mouse.click(150, 150, { button: 'right' })
			// Moving the pointer directly to PNG can close the submenu when it opens to the left.
			await withMenu(page, 'context-menu.copy-as.copy-as-png', (item) => item.focus())
			await page.keyboard.press('Enter')
			await waitForClipboardType(page, 'image/png')
			// Measure the actual export because the bounds vary with the hand-drawn stroke.
			const pixels = await page.evaluate(async () => {
				const [item] = await navigator.clipboard.read()
				const bitmap = await createImageBitmap(await item.getType('image/png'))
				const size = { w: bitmap.width, h: bitmap.height }
				bitmap.close()
				return size
			})

			await paste(page, source)
			await expect
				.poll(() => page.evaluate(() => editor.getOnlySelectedShape()))
				.toMatchObject({
					type: 'image',
					props: { w: Math.ceil(pixels.w / 2), h: Math.ceil(pixels.h / 2) },
				})
			await expect(page.locator('.tl-image').first()).toHaveJSProperty('naturalWidth', pixels.w)
			expect(await page.evaluate(() => editor.getCurrentPageShapes().length)).toBe(2)
		})
	}
})

test.describe('native paste', () => {
	for (const read of ['available', 'unavailable', 'rejected immediately']) {
		test(`prefers rich HTML to plain text when clipboard.read is ${read}`, async ({ page }) => {
			await page.evaluate(async (read) => {
				await navigator.clipboard.write([
					new ClipboardItem({
						'text/html': new Blob(['<p><strong>Formatted</strong></p>'], { type: 'text/html' }),
						'text/plain': new Blob(['Plain'], { type: 'text/plain' }),
					}),
				])
				if (read === 'unavailable') {
					Object.defineProperty(navigator.clipboard, 'read', { value: undefined })
				} else if (read === 'rejected immediately') {
					navigator.clipboard.read = async () => {
						throw new DOMException('Denied', 'NotAllowedError')
					}
				}
			}, read)
			await pasteWithKeyboard(page, { expectClipboardRead: read !== 'unavailable' })

			await expect
				.poll(() => page.evaluate(() => editor.getCurrentPageShapes()))
				.toMatchObject([
					{
						type: 'text',
						props: {
							richText: {
								content: [{ content: [{ text: 'Formatted', marks: [{ type: 'bold' }] }] }],
							},
						},
					},
				])
		})
	}

	test('uses plain text when the tldraw payload is malformed', async ({ page }) => {
		await page.evaluate(() =>
			navigator.clipboard.write([
				new ClipboardItem({
					'text/html': new Blob(['<div data-tldraw>invalid</div>'], { type: 'text/html' }),
					'text/plain': new Blob(['Fallback'], { type: 'text/plain' }),
				}),
			])
		)
		await page.keyboard.press('ControlOrMeta+v')
		await expect
			.poll(() =>
				page.evaluate(() =>
					editor.getCurrentPageShapes().map((shape) => editor.getShapeUtil(shape).getText(shape))
				)
			)
			.toEqual(['Fallback'])
	})

	for (const format of ['all formats', 'filename only', 'no clipboard.read']) {
		test(`prefers the image over HTML and text with ${format}`, async ({ page }) => {
			await page.evaluate(async (format) => {
				const canvas = document.createElement('canvas')
				canvas.width = 80
				canvas.height = 60
				const png = await new Promise<Blob>((resolve) => canvas.toBlob((blob) => resolve(blob!)))
				await navigator.clipboard.write([
					new ClipboardItem({
						'image/png': png,
						'text/html': new Blob(['<b>Caption</b>'], { type: 'text/html' }),
						'text/plain': new Blob(['Caption'], { type: 'text/plain' }),
					}),
				])
				if (format === 'no clipboard.read') {
					Object.defineProperty(navigator.clipboard, 'read', { value: undefined })
				} else if (format === 'filename only') {
					// Safari can expose a file on the event but only its name through the async API.
					navigator.clipboard.read = async () => [
						new ClipboardItem({ 'text/plain': new Blob(['image.png'], { type: 'text/plain' }) }),
					]
				}
			}, format)
			await pasteWithKeyboard(page, { expectClipboardRead: format !== 'no clipboard.read' })
			await expect
				.poll(() => page.evaluate(() => editor.getCurrentPageShapes()))
				.toMatchObject([{ type: 'image', props: { w: 80, h: 60 } }])
		})
	}
})
