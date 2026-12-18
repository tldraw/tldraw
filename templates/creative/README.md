<div alt style="text-align: center; transform: scale(.5);">
	<picture>
		<source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/tldraw/tldraw/main/assets/github-hero-dark.png" />
		<img alt="tldraw" src="https://raw.githubusercontent.com/tldraw/tldraw/main/assets/github-hero-light.png" />
	</picture>
</div>

This starter kit builds a campaign studio on top of [tldraw](https://github.com/tldraw/tldraw). A team lays out collateral for a client's brand on a canvas: social posts, stories, web banners and print, using the brand's logo, colours, type and approved photography. Each piece can be localised into other languages, and the client reviews and approves it on a shared page.

## Local development

Install dependencies with `npm install`.

Run the development server with `npm run dev`.

Open `http://localhost:5173/` in your browser to see the app.

## How it works

- **Brand kits.** Each page is one brand's campaign. A brand kit's colours fill slots in tldraw's palette and its fonts replace the serif and sans fonts, so every shape on the page renders in the brand. The library's Brand tab shows the logo, colours and type, and applies them to the selection.
- **Brand look.** Each brand kit defines a photography treatment: warmth, contrast, saturation and an optional tint of a brand colour in the shadows. It's applied to photos in collateral as an SVG colour matrix, on the canvas and in exports, and the inspector can switch a piece back to the original photo.
- **Collateral.** A piece of collateral is a frame of ordinary tldraw shapes: a cropped photo, colour blocks, text and the logo, laid out from a format in `src/collateral/formats.ts`. Everything in it stays editable on the canvas.
- **Copy and localisation.** Each campaign has a copy deck with a headline, body and call to action per locale. Text shapes record which copy they hold, so "Create variants" duplicates a piece, keeping any edits, and swaps in another locale's copy. The inspector edits copy in place and warns when it overflows the space the layout gives it, which longer languages often do.
- **Review.** Collateral moves from Draft to Ready for review. The client marks it Approved or Changes requested. Statuses show on the canvas and as counts in the inspector, and comments use `@tldraw/commenting`.
- **Client view.** A client sees only pages marked "Shared with client". They can review and comment but not edit. Use "Viewing as" in the top bar to switch between people.
- **Export.** "Download PNG" renders a piece at its channel size. "Export deck" opens a print view of every frame on the page.

## Photography

The photo library in `src/library/photos.json` comes from [Pexels](https://www.pexels.com), and photos load from Pexels's CDN, so the kit needs no API key to run. Each photo keeps its photographer credit, which the inspector shows.

To change the library, edit the searches in `scripts/curate-photos.mjs`, put a [Pexels API key](https://www.pexels.com/api/) in `.env` as `PEXELS_API_KEY` (see `.env.example`), and run `npm run curate-photos`. It needs Node 22.9 or later.

## Adding a brand

Brand kits live in `src/brand/brand-kits.ts`: colours, fonts, a tagline and a logo mark as SVG path data. Campaigns and their copy decks live in `src/campaign/campaigns.ts`. Fonts need `faces` with the font file URLs, so tldraw can load them before measuring text; see tldraw's [custom theme example](https://tldraw.dev/examples/custom-theme).

## Adding a format

Add an entry to `FORMATS` in `src/collateral/formats.ts`. A format gives its pixel size, where the photo and colour panel go, a slot for each piece of copy, and where the logo goes. Each copy slot has a maximum height, which is what the overflow warning checks.

## File structure

- **`src/App.tsx`:** Creates the store, seeds a page per campaign, and lays out the top bar, library, canvas and inspector.
- **`src/brand/`:** Brand kits and the mapping from a kit to a tldraw theme.
- **`src/campaign/campaigns.ts`:** Campaigns, locales and copy decks.
- **`src/collateral/`:** Formats, and creating, localising and checking collateral.
- **`src/library/`:** The photo library and placing photos.
- **`src/review/`:** Review statuses, shared pages and the client's permissions.
- **`src/layout/arrange.ts`:** Arranging shapes into a board.
- **`src/export/`:** PNG and deck export.
- **`src/ui/`:** The top bar, library, inspector, toolbar and on-canvas badges.
- **`src/people.ts`:** A stand-in directory of people and roles.

## Going to production

- **Identity.** Replace `src/people.ts` with your sign-in and roles.
- **Multiplayer.** Use [tldraw sync](https://tldraw.dev/docs/sync) so the team and the client see the same board. Comment records sync with the rest of the document.
- **Server rules.** The client view's rules run in the browser. Apply the same rules where you store the document.
- **Brand data.** Load brand kits, campaigns and copy decks from your DAM or CMS rather than from source files.
- **Licences.** Check the licence of every image and font you ship. Pexels photos are free to use; your clients' own assets will have their own terms.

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
