<div alt style="text-align: center; transform: scale(.5);">
	<picture>
		<source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/tldraw/tldraw/main/assets/github-hero-dark.png" />
		<img alt="tldraw" src="https://raw.githubusercontent.com/tldraw/tldraw/main/assets/github-hero-light.png" />
	</picture>
</div>

This starter kit builds a creative production board on top of [tldraw](https://github.com/tldraw/tldraw). A team generates and collects assets on a canvas in a client's brand, shortlists them, and shares a page with the client, who approves or requests changes. Every generated asset records where it came from.

## Local development

Install dependencies with `npm install`.

Run the development server with `npm run dev`.

Open `http://localhost:5173/` in your browser to see the app.

The kit generates placeholder images locally, so it runs with no API key. To use a real model, set `VITE_IMAGE_ENDPOINT` to an endpoint you host (see [Image generation](#image-generation)).

## How it works

- **Brand kits.** Each page belongs to a client brand. A brand kit's colours replace slots in tldraw's palette and its fonts replace the sans and serif fonts, so switching a page's brand recolours the style panel and every shape that uses those colours.
- **Generation with provenance.** Generated images are image shapes whose `meta.provenance` records the prompt, model, provider, seed, brand, who generated it and when, and the image it is a variation of. Variations are placed in a row stepping right and down from their source, so repeated rounds read as a trail.
- **Review.** Each asset has a `meta.review` status. The team marks assets as candidate, picked or rejected; the client marks them approved or changes requested. Statuses show as badges on the canvas and as counts in the inspector. Comments use `@tldraw/commenting`, so anyone can pin a thread to an asset.
- **Client view.** A page marked "Shared with client" is the only kind of page a client reviewer sees. As a client, the toolbar and menus offer no editing, shape changes other than review status are rejected, and shapes can't be deleted. Use "Viewing as" in the header to switch between people.
- **Boards and export.** "Arrange into board" lays the selected assets out in a grid inside a frame. "Export deck" renders each top-level frame on the page to an image and opens a print view with one frame per landscape page; save it as a PDF from the print dialog.

## Image generation

`src/generate/image-provider.ts` defines an `ImageProvider`. The kit picks one at startup:

- With no configuration it uses `placeholderProvider`, which draws an SVG in the page's brand colours.
- With `VITE_IMAGE_ENDPOINT` set, it uses `httpProvider`, which sends this request to your endpoint:

```json
{
	"prompt": "…with the brand's prompt guidance appended",
	"count": 4,
	"reference": "optional source image URL"
}
```

and expects this response:

```json
{ "images": [{ "src": "https://…", "w": 1024, "h": 1024, "model": "your-model", "seed": 123 }] }
```

Keep your model API keys on that server, never in the browser.

## Adding a brand

Brand kits live in `src/brand/brand-kits.ts`. Add an entry with the client's colours, fonts and prompt guidance. System font stacks need no `faces`; for a licensed font, add `faces` with the font file URLs, as in tldraw's [custom theme example](https://tldraw.dev/examples/custom-theme).

## File structure

- **`src/App.tsx`:** Creates the store, including comment records, and renders the header, canvas and inspector.
- **`src/brand/`:** Brand kits and the mapping from a kit to a tldraw theme.
- **`src/generate/`:** The image provider and the code that places generated images with their provenance.
- **`src/review/asset-meta.ts`:** Provenance and review types, and helpers to read and update them.
- **`src/review/client-view.ts`:** Shared pages and the client reviewer's permissions.
- **`src/layout/arrange.ts`:** Arranging assets into a board.
- **`src/export/export-deck.ts`:** Exporting frames as a deck.
- **`src/ui/`:** The header, inspector and on-canvas review badges.
- **`src/people.ts`:** A stand-in directory of people and roles.

## Going to production

- **Identity.** Replace `src/people.ts` with your sign-in and roles.
- **Multiplayer.** Use [tldraw sync](https://tldraw.dev/docs/sync) so the team and the client see the same board. Comment records sync with the rest of the document.
- **Server rules.** The client view's rules run in the browser. Apply the same rules where you store the document.
- **Assets.** Generated images are stored inline. Upload them to your storage with a [`TLAssetStore`](https://tldraw.dev/docs/assets) instead.

## License

This project is part of the tldraw SDK. It is provided under the [tldraw SDK license](https://github.com/tldraw/tldraw/blob/main/LICENSE.md).

You can use the tldraw SDK in commercial or non-commercial projects so long as you preserve the "Made with tldraw" watermark on the canvas. To remove the watermark, you can purchase a [business license](https://tldraw.dev/pricing). Visit [tldraw.dev](https://tldraw.dev) to learn more.

## Trademarks

Copyright (c) 2024-present tldraw Inc. The tldraw name and logo are trademarks of tldraw. Please see our [trademark guidelines](https://github.com/tldraw/tldraw/blob/main/TRADEMARKS.md) for info on acceptable usage.

## Distributions

You can find tldraw on npm [here](https://www.npmjs.com/package/@tldraw/tldraw?activeTab=versions).

## Contribution

Please see our [contributing guide](https://github.com/tldraw/tldraw/blob/main/CONTRIBUTING.md). Found a bug? Please [submit an issue](https://github.com/tldraw/tldraw/issues/new).

## Community

Have questions, comments or feedback? [Join our discord](https://discord.tldraw.com/). For the latest news and release notes, visit [tldraw.dev](https://tldraw.dev).

## Contact

Find us on Twitter/X at [@tldraw](https://twitter.com/tldraw).
