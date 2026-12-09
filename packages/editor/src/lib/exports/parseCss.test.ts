import { parseCss, parseCssFontFamilyValue, parseCssValueUrls } from './parseCss'

test('extracts font faces and imports while ignoring unrelated CSS rules', () => {
	expect(parseCss(``, 'https://example.com')).toMatchInlineSnapshot(`
		{
		  "fontFaces": [],
		  "imports": [],
		}
	`)

	expect(
		parseCss(
			`
				body {
					color: red;
					background-image: url('https://example.com/image.jpg');
				}
			`,
			'https://example.com'
		)
	).toMatchInlineSnapshot(`
		{
		  "fontFaces": [],
		  "imports": [],
		}
	`)

	expect(
		parseCss(
			`
				@import url('https://example.com/font.css');

				@font-face {
					font-family: 'Inter';
					font-style: normal;
					font-weight: 500;
					font-display: swap;
					src:
						url(https://fonts.gstatic.com/s/inter/v18/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa2JL7W0Q5n-wU.woff2)
						url("local.other")
						format('woff2');
					unicode-range: U+0460-052F, U+1C80-1C88, U+20B4, U+2DE0-2DFF, U+A640-A69F, U+FE2E-FE2F;
				}

				@import url ( "thing.css" ) screen and (min-width: 900px);
				@import 'test.css' screen and (min-width: 900px);

				body {
					color: red;
					background-image: url('https://example.com/image.jpg');
				}

				@font-face {
					font-family: "Inter";
					font-style: normal;
					font-weight: 500;
					font-display: swap;
					src: url('my-font.woff2') format('woff2');
					unicode-range: U+0460-052F, U+1C80-1C88, U+20B4, U+2DE0-2DFF, U+A640-A69F, U+FE2E-FE2F;
					font-family: "Inter2";
					font-family: Inter3;
					font-family: 'Inter3'
				}
			`,
			'https://example.com'
		)
	).toMatchInlineSnapshot(`
		{
		  "fontFaces": [
		    {
		      "fontFace": "
							font-family: 'Inter';
							font-style: normal;
							font-weight: 500;
							font-display: swap;
							src:
								url(https://fonts.gstatic.com/s/inter/v18/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa2JL7W0Q5n-wU.woff2)
								url("local.other")
								format('woff2');
							unicode-range: U+0460-052F, U+1C80-1C88, U+20B4, U+2DE0-2DFF, U+A640-A69F, U+FE2E-FE2F;
						",
		      "fontFamilies": Set {
		        "inter",
		      },
		      "urls": [
		        {
		          "original": "https://fonts.gstatic.com/s/inter/v18/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa2JL7W0Q5n-wU.woff2",
		          "resolved": "https://fonts.gstatic.com/s/inter/v18/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa2JL7W0Q5n-wU.woff2",
		        },
		        {
		          "original": "local.other",
		          "resolved": "https://example.com/local.other",
		        },
		      ],
		    },
		    {
		      "fontFace": "
							font-family: "Inter";
							font-style: normal;
							font-weight: 500;
							font-display: swap;
							src: url('my-font.woff2') format('woff2');
							unicode-range: U+0460-052F, U+1C80-1C88, U+20B4, U+2DE0-2DFF, U+A640-A69F, U+FE2E-FE2F;
							font-family: "Inter2";
							font-family: Inter3;
							font-family: 'Inter3'
						",
		      "fontFamilies": Set {
		        "inter",
		        "inter2",
		        "inter3",
		      },
		      "urls": [
		        {
		          "original": "my-font.woff2",
		          "resolved": "https://example.com/my-font.woff2",
		        },
		      ],
		    },
		  ],
		  "imports": [
		    {
		      "extras": "",
		      "url": "https://example.com/font.css",
		    },
		    {
		      "extras": " screen and (min-width: 900px)",
		      "url": "thing.css",
		    },
		    {
		      "extras": " screen and (min-width: 900px)",
		      "url": "test.css",
		    },
		  ],
		}
	`)
})

test('lowercases font families and strips quotes while retaining embedded commas', () => {
	expect(parseCssFontFamilyValue('Inter')).toMatchInlineSnapshot(`
		Set {
		  "inter",
		}
	`)
	expect(
		parseCssFontFamilyValue(
			`"Goudy Bookletter 1911", "I have, 'stuff'", Georgia, 'Lucida Console', sans-serif`
		)
	).toMatchInlineSnapshot(`
		Set {
		  "goudy bookletter 1911",
		  "i have, 'stuff'",
		  "georgia",
		  "lucida console",
		  "sans-serif",
		}
	`)
})

describe('parseCssValueUrls', () => {
	const base = 'http://example.com/image.png'
	test.each([
		base,
		'../images/image.png',
		base + '?size=large',
		base + '#section1',
		base + '?size=large#section1',
		'http://example.com/im@ge.png',
		'http://example.com/im@ge$.png',
		'http://example.com/im%20age.png',
		'http://example.com/image\\ space.png',
		'image\\(name\\).png',
		'image\\20 name.png',
		'image\u00a0name.png',
		'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUA',
	])('extracts an unquoted URL and preserves its source text for %s', (url) => {
		const original = 'url(' + url + ')'
		expect(parseCssValueUrls(original)).toEqual([{ original, url }])
	})
	test.each([
		base,
		'../images/image.png',
		'http://example.com/white space.png',
		'http://example.com/image(name).png',
		'image\\\nname.png',
	])('preserves quoted URL contents for %s', (url) => {
		for (const quote of ["'", '"']) {
			const original = 'url(   ' + quote + url + quote + '   )'
			expect(parseCssValueUrls(original)).toEqual([{ original, url }])
		}
	})
	test.each(['url(#arrowhead)', 'url()', 'url(   )', '#ffffff;', 'url(' + base])(
		'ignores local fragments and missing URLs in %s',
		(value) => {
			expect(parseCssValueUrls(value)).toEqual([])
		}
	)
	test('extracts multiple URLs in order among other CSS values', () => {
		expect(parseCssValueUrls('#fff url(a.png), url("b.png") no-repeat;')).toEqual([
			{ original: 'url(a.png)', url: 'a.png' },
			{ original: 'url("b.png")', url: 'b.png' },
		])
	})
	test('ignores longer function names alongside a valid URL', () => {
		expect(parseCssValueUrls('url(a.png) noturl(b.png) my-url(c.png)')).toEqual([
			{ original: 'url(a.png)', url: 'a.png' },
		])
	})

	test('excludes surrounding whitespace but keeps the original token for replacement', () => {
		expect(parseCssValueUrls('url( image.png )')).toEqual([
			{ original: 'url( image.png )', url: 'image.png' },
		])
	})

	test.each(['url(image(name).png)', 'url(white space.png)'])(
		'ignores invalid unquoted CSS %s without losing the next URL',
		(value) => {
			expect(parseCssValueUrls(value + ', url(ok.png)')).toEqual([
				{ original: 'url(ok.png)', url: 'ok.png' },
			])
		}
	)

	test('preserves escaped quotes and spaces inside a quoted URL', () => {
		const original = 'URL( "a\\" b.png" )'
		expect(parseCssValueUrls(original)).toEqual([{ original, url: 'a\\" b.png' }])
	})
})

test('resolves padded font URLs and ignores unrelated functions', () => {
	const { fontFaces } = parseCss(
		'@font-face { src: noturl(wrong.woff2), url( font.woff2 ) format("woff2"); }',
		'https://example.com/fonts/style.css'
	)
	expect(fontFaces[0].urls).toEqual([
		{ original: 'font.woff2', resolved: 'https://example.com/fonts/font.woff2' },
	])
})
