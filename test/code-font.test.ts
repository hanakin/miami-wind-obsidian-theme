import { type Browser, chromium } from "playwright";
import { afterAll, beforeAll, expect, it } from "vitest";
import { compile } from "../scripts/pipeline";

let browser: Browser;
let theme: string;
beforeAll(async () => {
	browser = await chromium.launch({ headless: true });
	theme = (await compile()).css;
});
afterAll(async () => {
	await browser.close();
});

it.each([false, true])(
	"reading code follows Obsidian’s code font chain with missing theme font=%s",
	async (missing) => {
		const page = await browser.newPage();
		try {
			await page.setContent(`
				<style>
					body {
						--font-monospace-override: '??';
						--font-monospace-default: monospace;
						--font-monospace: var(--font-monospace-override), var(--font-monospace-theme), var(--font-monospace-default);
					}
					code { font-size: 16px; }
					#reference { font-family: var(--font-monospace); }
				</style>
				<body class="theme-dark"><div class="markdown-rendered"><code>iiiiWWWW0000</code></div><code id="reference">iiiiWWWW0000</code></body>
			`);
			await page.addStyleTag({ content: theme });
			if (missing)
				await page.addStyleTag({
					content:
						".theme-dark { --font-monospace-theme: 'Missing Miami Wind test font'; }",
				});
			const fonts = await page.locator("code").evaluateAll((nodes) =>
				nodes.map((node) => {
					const range = document.createRange();
					range.selectNodeContents(node);
					return {
						family: getComputedStyle(node).fontFamily,
						width: range.getBoundingClientRect().width,
					};
				}),
			);
			expect(fonts[0]).toEqual(fonts[1]);
			expect(fonts[0]?.family).toContain(
				missing ? "Missing Miami Wind test font" : "JetBrainsMono Nerd Font",
			);
			expect(fonts[0]?.family).toMatch(/monospace$/);
		} finally {
			await page.close();
		}
	},
);
