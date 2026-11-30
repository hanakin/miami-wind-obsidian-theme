// The extra button set: buttons no fixture of the main set shows (only hidden copies, or a state or
// dialog no scene there reaches). Own list, own fixtures (see capture-buttons.ts); the main set and
// its checklist know nothing of it. Each item names the workbench places it shows (ItemDef.places).
import { INPAGE } from "./inpage.ts";
import { WORK } from "./obsidian.ts";
import { baseLayout, click, settingsWindow } from "./scenes.ts";
import type { Ctx, ItemDef, Scene, Target } from "./types.ts";

const leaf = (sel: string, text?: string): Target => ({
	sel,
	in: "leaf",
	...(text ? { text } : {}),
});
/** The first shown match, scrolled into view and given to the page as window.__at. */
const SHOWN =
	"const shown = (s, text) => [...document.querySelectorAll(s)].find((e) => e.getClientRects().length && (!text || e.textContent.trim() === text || e.getAttribute('aria-label') === text));";

async function waitFor(ctx: Ctx, sel: string, ms = 6000): Promise<void> {
	const ok = await ctx.js<boolean>(
		`${SHOWN} for (let t = 0; t < arg[1]; t += 100) { if (shown(arg[0])) { await sleep(350); return true; } await sleep(100); } return false;`,
		[sel, ms],
	);
	if (!ok) throw new Error(`did not show: ${sel}`);
}

async function boxOf(ctx: Ctx, sel: string, text = ""): Promise<[number, number, number, number]> {
	const b = await ctx.js<[number, number, number, number] | null>(
		`${SHOWN} const e = shown(arg[0], arg[1]); if (!e) return null; e.scrollIntoView({ block: 'nearest' }); await sleep(150); const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height];`,
		[sel, text],
	);
	if (!b) throw new Error(`not shown: ${sel} ${text}`);
	return b;
}

/** Clicks the first shown match with the real pointer. */
async function press(ctx: Ctx, sel: string, text = ""): Promise<void> {
	const [x, y, w, h] = await boxOf(ctx, sel, text);
	await ctx.page.mouse.click(x + w / 2, y + h / 2);
	await ctx.sleep(500);
}

/** Hovers the first shown match with the real pointer, near its left side, and stays there. */
async function hover(ctx: Ctx, sel: string, text = ""): Promise<void> {
	const [x, y, w, h] = await boxOf(ctx, sel, text);
	await ctx.page.mouse.move(x + w / 2 - 12, y + h / 2, { steps: 2 });
	await ctx.page.mouse.move(x + w / 2, y + h / 2, { steps: 4 });
	await ctx.sleep(500);
}

/** Types in the first shown search field of the selector. */
async function typeIn(ctx: Ctx, sel: string, text = "e"): Promise<void> {
	await press(ctx, sel);
	await ctx.page.keyboard.type(text, { delay: 40 });
	await ctx.sleep(900);
}

async function closeOverlays(ctx: Ctx): Promise<void> {
	for (let i = 0; i < 8; i++) {
		if (!(await ctx.js<number>("return cap.overlays();"))) return;
		await ctx.page.keyboard.press("Escape");
		await ctx.sleep(150);
	}
}

const pane = (type: string) => `.workspace-leaf-content[data-type='${type}']`;

/** Opens a sidebar pane for a note (in the sidebar it is already in, or the right one). */
async function showPane(ctx: Ctx, type: string, file = "Markdown/Kitchen sink.md"): Promise<void> {
	await closeOverlays(ctx);
	await ctx.open(file, "live");
	await ctx.js(
		"let l = app.workspace.getLeavesOfType(arg[0])[0]; if (!l) { l = app.workspace.getRightLeaf(false); await l.setViewState({ type: arg[0], state: { file: arg[1] }, active: true }); } await app.workspace.revealLeaf(l); await sleep(900);",
		[type, file],
	);
}

/** The clear button of a pane's own search filter, after typing in it. */
function paneClear(id: string, type: string, place: string, file?: string): ItemDef {
	const target = `${pane(type)} .search-input-container`;
	return {
		id,
		component: "search-input",
		surface: "sidebar",
		target: pane(type),
		expect: ":has(.search-input-clear-button)",
		before: async (ctx) => {
			await showPane(ctx, type, file);
			const open = await ctx.js<boolean>(`${SHOWN} return !!shown(arg);`, `${target} input`);
			if (!open) await press(ctx, `${pane(type)} .clickable-icon[aria-label='Show search filter']`);
			await typeIn(ctx, `${target} input`);
		},
		places: { [place]: { sel: `${target} .search-input-clear-button` } },
	};
}

const panes: Scene = {
	id: "buttons.panes",
	surface: "sidebar",
	source: "buttons:panes",
	setup: baseLayout,
	items: [
		paneClear("buttons.pane-clear.bookmarks", "bookmarks", "clear-x-search-field-bookmarks-pane"),
		paneClear(
			"buttons.pane-clear.backlinks",
			"backlink",
			"clear-x-search-field-backlinks-pane",
			"Markdown/Headings.md",
		),
		paneClear(
			"buttons.pane-clear.all-properties",
			"all-properties",
			"clear-x-search-field-all-properties-pane",
		),
		paneClear(
			"buttons.pane-clear.outline",
			"outline",
			"clear-x-search-field-outline-pane",
			"Markdown/Headings.md",
		),
		paneClear("buttons.pane-clear.tags", "tag", "clear-x-search-field-tags-pane"),
		...(
			[
				["file-properties", "file-properties-tab-icon-right-sidebar-tab-icons"],
				["footnotes", "footnotes-tab-icon-right-sidebar-tab-icons"],
				["sync", "sync-history-tab-icon-right-sidebar-tab-icons"],
				["webviewer-history", "web-history-tab-icon-right-sidebar-tab-icons"],
			] as const
		).map(
			([type, place]): ItemDef => ({
				id: `buttons.right-tab.${type}`,
				component: "sidebar-tab",
				surface: "right-sidebar",
				target: ".mod-right-split .workspace-tab-header-container",
				expect: `:has([data-type='${type}'])`,
				before: async (ctx) => {
					await ctx.js(
						"for (const t of ['file-properties', 'footnotes', 'sync', 'webviewer-history']) for (const l of app.workspace.getLeavesOfType(t)) l.detach(); await sleep(200);",
					);
					await showPane(ctx, type, "Markdown/Gaps.md");
				},
				places: {
					[place]: `.mod-right-split .workspace-tab-header[data-type='${type}']`,
				},
			}),
		),
		{
			id: "buttons.file-properties.wrong-type",
			component: "property",
			surface: "right-sidebar",
			target: pane("file-properties"),
			expect: ":has(.metadata-property-warning-icon)",
			before: (ctx) => showPane(ctx, "file-properties", "Markdown/Gaps.md"),
			places: {
				"wrong-type-warning-icon-on-a-property-file-properties-pane": "",
			},
		},
		{
			id: "buttons.unknown-view",
			component: "empty-state",
			surface: "workspace",
			target: {
				sel: ".workspace-leaf-content.mod-unknown, .mod-unknown",
				in: "leaf",
			},
			expect: ":has(.empty-state-action)",
			before: async (ctx) => {
				await ctx.js(
					"let l; for (let i = 0; i < 2; i++) { l = app.workspace.getLeaf('tab'); await l.setViewState({ type: 'footnotes', state: { file: 'Markdown/Gaps.md' }, active: true }); } app.workspace.setActiveLeaf(l, { focus: true }); await sleep(500); await app.internalPlugins.getPluginById('footnotes').disable(); await sleep(800);",
				);
			},
			note: "A tab whose view's plugin was turned off.",
			places: {
				"close-button-tab-of-a-view-that-no-longer-exists": leaf(".empty-state-action", "Close"),
				"close-all-button-tab-of-a-view-that-no-longer-exists": leaf(
					".empty-state-action",
					"Close all",
				),
			},
		},
	],
	teardown: async (ctx) => {
		await ctx.js(
			"await app.internalPlugins.getPluginById('footnotes').enable(); for (const l of app.workspace.getLeavesOfType('footnotes')) l.detach(); await sleep(300);",
		);
	},
};

const MORE = [
	".search-result-hover-button:not(.mod-bottom)",
	".search-result-hover-button.mod-bottom",
];
/** "Show more context" above and below a search result: shown while the result is hovered. */
function moreContext(
	id: string,
	scope: string,
	places: [string, string],
	before: (ctx: Ctx) => Promise<void>,
	surface: string,
): ItemDef {
	const match = `${scope} .search-result-file-match:has(.search-result-hover-button)`;
	return {
		id,
		component: "search-result",
		surface,
		pointer: true,
		pseudo: ["hover"],
		state: "hover",
		target: { sel: match },
		before: async (ctx) => {
			await before(ctx);
			await ctx.js(
				`${SHOWN} shown(arg)?.scrollIntoView({ block: 'center' }); await sleep(300);`,
				match,
			);
			await hover(ctx, match);
		},
		places: {
			[places[0]]: `${match} ${MORE[0]}`,
			[places[1]]: `${match} ${MORE[1]}`,
		},
		note: "The two buttons only show while their result is hovered: the real pointer is on it.",
	};
}
const ctxPlaces = (where: string): [string, string] => [
	`show-more-context-above-on-every-result-${where}`,
	`show-more-context-below-on-every-result-${where}`,
];

const results: Scene = {
	id: "buttons.results",
	surface: "sidebar",
	source: "buttons:search-results",
	setup: async (ctx) => {
		await baseLayout(ctx);
		const lines = Array.from({ length: 30 }, (_, i) =>
			i % 10 === 4
				? "A line that links [[Target]] and names palmtree, like Kitchen sink."
				: `Line ${i + 1} of plain text around it.`,
		);
		await ctx.js(
			`${makeNote("Buttons/Long note.md", lines.join("\n\n"))} ${makeNote("Buttons/Target.md", "# Target\n\nShort text.\n")} ${makeNote("Buttons/Query.md", "# Query\n\n```query\npalmtree\n```\n\nText after.\n")} await sleep(1500);`,
		);
	},
	items: [
		moreContext(
			"buttons.more-context.search",
			pane("search"),
			ctxPlaces("search-pane"),
			async (ctx) => {
				await ctx.js(
					"app.internalPlugins.getPluginById('global-search').instance.openGlobalSearch('palmtree'); await sleep(1800);",
				);
			},
			"left-sidebar",
		),
		moreContext(
			"buttons.more-context.outgoing",
			".outgoing-link-pane",
			ctxPlaces("outgoing-links-pane"),
			async (ctx) => {
				await showPane(ctx, "outgoing-link", "Buttons/Long note.md");
				await ctx.js(
					"const p = app.workspace.getLeavesOfType('outgoing-link')[0].view.outgoingLink; if (p.unlinkedCollapsed) p.toggleUnlinkedCollapsed(); await sleep(1800);",
				);
			},
			"right-sidebar",
		),
		moreContext(
			"buttons.more-context.query-live",
			".cm-preview-code-block",
			ctxPlaces("search-results-query-block-in-a-note-live-preview"),
			async (ctx) => {
				await ctx.open("Buttons/Query.md", "live");
				await waitFor(ctx, ".cm-preview-code-block .search-result-file-match");
			},
			"editor-live-preview",
		),
		moreContext(
			"buttons.more-context.query-reading",
			".el-pre",
			ctxPlaces("search-results-query-block-in-a-note-reading-view"),
			async (ctx) => {
				await ctx.open("Buttons/Query.md", "reading");
				await waitFor(ctx, ".el-pre .search-result-file-match");
			},
			"editor-reading-view",
		),
	],
};

/** Backlinks at the bottom of a note (off by default; turned off again at the end). */
const footerBacklinks: Scene = {
	id: "buttons.footer-backlinks",
	surface: "editor-live-preview",
	source: "buttons:backlinks-in-document",
	setup: async (ctx) => {
		await results.setup(ctx);
		await ctx.open("Buttons/Target.md", "live");
		await ctx.js(
			"const p = app.internalPlugins.getPluginById('backlink').instance; if (!p.options.backlinkInDocument) app.commands.executeCommandById('backlink:toggle-backlinks-in-document'); await sleep(900);",
		);
	},
	items: (["live", "reading"] as const).flatMap((mode): ItemDef[] => {
		const scope =
			mode === "live" ? ".cm-sizer .embedded-backlinks" : ".mod-footer .embedded-backlinks";
		const where = `backlinks-in-a-note-${mode === "live" ? "editing" : "reading-view"}`;
		const surface = mode === "live" ? "editor-live-preview" : "editor-reading-view";
		const show = async (ctx: Ctx) => {
			await ctx.open("Buttons/Target.md", mode);
			await ctx.sleep(900);
			await ctx.js(
				`${SHOWN} const s = [...document.querySelectorAll('.embedded-backlinks')].find((e) => e.isConnected); s?.scrollIntoView({ block: 'center' }); await sleep(800);`,
			);
			await waitFor(ctx, `${scope} .search-result-file-match`);
		};
		return [
			moreContext(`buttons.more-context.footer-${mode}`, scope, ctxPlaces(where), show, surface),
			{
				id: `buttons.footer-backlinks.clear-${mode}`,
				component: "search-input",
				surface,
				target: { sel: scope },
				expect: ":has(.search-input-clear-button)",
				before: async (ctx) => {
					await show(ctx);
					await ctx.page.mouse.move(700, 1);
					const input = `${scope} .search-input-container input`;
					if (!(await ctx.js<boolean>(`${SHOWN} return !!shown(arg);`, input)))
						await press(ctx, `${scope} .clickable-icon[aria-label='Show search filter']`);
					await typeIn(ctx, input);
				},
				places: {
					[`clear-x-search-field-${where}`]: `${scope} .search-input-clear-button`,
				},
			},
		];
	}),
	teardown: async (ctx) => {
		await ctx.js(
			"const p = app.internalPlugins.getPluginById('backlink').instance; if (p.options.backlinkInDocument) app.commands.executeCommandById('backlink:toggle-backlinks-in-document'); await sleep(400);",
		);
	},
};

/** Writes a throwaway note in the capture vault (page JS). */
const makeNote = (path: string, text: string) =>
	`{ const v = app.vault; const [path, text] = ${JSON.stringify([path, text])}; if (!v.getAbstractFileByPath('Buttons')) await v.createFolder('Buttons'); const f = v.getAbstractFileByPath(path); if (f) await v.modify(f, text); else await v.create(path, text); }`;

function pdfFile(objects: string[]): string {
	let pdf = "%PDF-1.4\n";
	const at = objects.map((o, i) => {
		const start = pdf.length;
		pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
		return `${String(start).padStart(10, "0")} 00000 n \n`;
	});
	const start = pdf.length;
	return `${pdf}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.join("")}trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
}

/** A one-page PDF with a link that opens the viewer's find bar (a standard PDF named action). */
function findPdf(): string {
	const objects = [
		"<< /Type /Catalog /Pages 2 0 R >>",
		"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
		"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R /Annots [6 0 R] >>",
		"<< /Length 88 >>\nstream\nBT /F1 18 Tf 40 220 Td (A PDF with a find link.) Tj 0 -60 Td (Open find) Tj ET            \nendstream",
		"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
		"<< /Type /Annot /Subtype /Link /Rect [30 150 160 185] /Border [0 0 1] /A << /S /Named /N /Find >> >>",
	];
	return pdfFile(objects);
}

/** A one-page PDF whose outline has an entry with another under it. */
function outlinePdf(): string {
	return pdfFile([
		"<< /Type /Catalog /Pages 2 0 R /Outlines 6 0 R >>",
		"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
		"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
		"<< /Length 55 >>\nstream\nBT /F1 18 Tf 40 220 Td (A PDF with an outline.) Tj ET  \nendstream",
		"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
		"<< /Type /Outlines /First 7 0 R /Last 9 0 R /Count 3 >>",
		"<< /Title (Chapter one) /Parent 6 0 R /Next 9 0 R /First 8 0 R /Last 8 0 R /Count 1 /Dest [3 0 R /Fit] >>",
		"<< /Title (Section in it) /Parent 7 0 R /Dest [3 0 R /Fit] >>",
		"<< /Title (Chapter two) /Parent 6 0 R /Prev 7 0 R /Dest [3 0 R /Fit] >>",
	]);
}

const FIND_PLACES = {
	"match-case-icon": ".input-right-decorator",
	"previous-match-icon": ".clickable-icon[aria-label='Shift + F3']",
	"next-match-icon": ".clickable-icon[aria-label='F3']",
	"search-settings-icon": ".pdf-findbar-settings-btn",
	"close-x":
		".pdf-search-wrapper .clickable-icon:not(.pdf-toolbar-button):not(.input-right-decorator):not(.pdf-findbar-settings-btn)",
	"clear-x-find-field": ".search-input-clear-button",
};

/** Parts of embeds: find in an embedded PDF, search in an embedded base, an embedded note's properties. */
const embeds: Scene = {
	id: "buttons.embeds",
	surface: "editor-live-preview",
	source: "buttons:embeds",
	setup: async (ctx) => {
		await baseLayout(ctx);
		await ctx.js(
			"if (!app.vault.getAbstractFileByPath('Buttons')) await app.vault.createFolder('Buttons'); if (!app.vault.getAbstractFileByPath('Buttons/find.pdf')) await app.vault.createBinary('Buttons/find.pdf', new TextEncoder().encode(arg).buffer);",
			findPdf(),
		);
		await ctx.js(
			`${makeNote("Buttons/PDF.md", "# PDF\n\n![[find.pdf]]\n")} ${makeNote("Buttons/Base.md", "# Base\n\n![[Base.base]]\n")} ${makeNote("Buttons/Base block.md", '# Base block\n\n```base\nfilters:\n  and:\n    - file.inFolder("Markdown")\nviews:\n  - type: table\n    name: Notes\n    order:\n      - file.name\n```\n')} ${makeNote("Buttons/Note.md", "# Note\n\n![[Gaps]]\n")} ${makeNote("Buttons/Link.md", "# Link\n\nHover over [[Gaps]] here.\n")} await sleep(1200);`,
		);
	},
	items: [
		...(["live", "reading"] as const).map((mode): ItemDef => {
			const scope = `${mode === "live" ? ".internal-embed" : ".el-p"}`;
			const root = `.workspace-leaf.mod-active ${scope} .pdf-findbar`;
			const where = `pdf-embedded-in-a-note-${mode === "live" ? "live-preview" : "reading-view"}-find-bar`;
			return {
				id: `buttons.pdf-embed-find.${mode}`,
				component: "pdf-findbar",
				surface: mode === "live" ? "editor-live-preview" : "editor-reading-view",
				target: leaf(".pdf-embed"),
				expect: ":has(.pdf-findbar)",
				before: async (ctx) => {
					await ctx.open("Buttons/PDF.md", mode);
					await waitFor(ctx, ".workspace-leaf.mod-active .pdf-embed .annotationLayer a", 15000);
					await press(ctx, ".workspace-leaf.mod-active .pdf-embed .annotationLayer a");
					await typeIn(
						ctx,
						`${root} input[type='search'], ${root} .search-input-container input`,
						"find",
					);
				},
				note: "Ctrl+F searches the note around an embedded PDF; the PDF's own find bar opens from a link in the PDF with the standard Find action.",
				places: Object.fromEntries(
					Object.entries(FIND_PLACES).map(([k, v]) => [
						`${k}-${where}`,
						`${root} ${v}, ${root}${v}`,
					]),
				),
			};
		}),
		...(
			[
				[
					"embed-live",
					"Buttons/Base.md",
					"live",
					"clear-x-search-field-base-embedded-in-a-note-live-preview-search-row",
				],
				[
					"embed-reading",
					"Buttons/Base.md",
					"reading",
					"clear-x-search-field-base-embedded-in-a-note-reading-view-search-row",
				],
				[
					"block-live",
					"Buttons/Base block.md",
					"live",
					"clear-x-search-field-base-code-block-in-a-note-live-preview-search-row",
				],
				[
					"block-reading",
					"Buttons/Base block.md",
					"reading",
					"clear-x-search-field-base-code-block-in-a-note-reading-view-search-row",
				],
			] as const
		).map(
			([name, file, mode, place]): ItemDef => ({
				id: `buttons.base-search.${name}`,
				component: "search-input",
				surface: mode === "live" ? "editor-live-preview" : "editor-reading-view",
				target: leaf(".bases-embed, .block-language-base, .bases-view"),
				before: async (ctx) => {
					await ctx.open(file, mode);
					await waitFor(ctx, ".workspace-leaf.mod-active .bases-toolbar", 8000);
					await ctx.sleep(600);
					await press(
						ctx,
						".workspace-leaf.mod-active .bases-toolbar-search .text-icon-button, .workspace-leaf.mod-active .bases-toolbar-search",
					);
					await typeIn(ctx, ".workspace-leaf.mod-active .bases-search-row input");
				},
				places: {
					[place]: leaf(".bases-search-row .search-input-clear-button"),
				},
			}),
		),
		{
			id: "buttons.reading.wrong-type",
			component: "property",
			surface: "editor-reading-view",
			target: leaf(".markdown-reading-view .metadata-container"),
			expect: ":has(.metadata-property-warning-icon)",
			before: async (ctx) => {
				await closeOverlays(ctx);
				await ctx.open("Markdown/Gaps.md", "reading");
				await ctx.sleep(600);
			},
			places: {
				"wrong-type-warning-icon-on-a-property-note-reading-view-properties": leaf(
					"[data-property-key='mismatch'] .metadata-property-warning-icon",
				),
			},
		},
		{
			id: "buttons.reading.copy-code",
			component: "code-block",
			surface: "editor-reading-view",
			pointer: true,
			pseudo: ["hover"],
			state: "hover",
			target: leaf(".markdown-reading-view pre"),
			before: async (ctx) => {
				await ctx.open("Markdown/Code.md", "reading");
				await ctx.sleep(500);
				await hover(ctx, ".workspace-leaf.mod-active .markdown-reading-view pre");
			},
			places: {
				"copy-code-button-note-reading-view": leaf(".markdown-reading-view pre .copy-code-button"),
			},
		},
		{
			id: "buttons.backlinks.link",
			component: "search-result",
			surface: "right-sidebar",
			pointer: true,
			pseudo: ["hover"],
			state: "hover",
			target: `${pane("backlink")} .search-result-file-match:has(.search-result-file-match-replace-button)`,
			before: async (ctx) => {
				await showPane(ctx, "backlink", "Markdown/Kitchen sink.md");
				await ctx.js(
					"const p = app.workspace.getLeavesOfType('backlink')[0].view.backlink; if (p.unlinkedCollapsed) p.toggleUnlinkedCollapsed(); await sleep(1800);",
				);
				await hover(
					ctx,
					`${pane("backlink")} .search-result-file-match:has(.search-result-file-match-replace-button)`,
				);
			},
			places: {
				"link-button-on-a-result-backlinks-pane-unlinked-mentions": "",
			},
		},
	],
};

const openBase = (view: string) => async (ctx: Ctx) => {
	await closeOverlays(ctx);
	await ctx.js(
		`const ws = app.workspace; const l = ws.getMostRecentLeaf(ws.rootSplit); await l.setViewState({ type: 'bases', state: { file: 'Base.base', viewName: ${JSON.stringify(view)} }, active: true }); ws.setActiveLeaf(l, { focus: true }); await sleep(1500);`,
	);
};

/** Parts of a base's popups and search row. */
const bases: Scene = {
	id: "buttons.bases",
	surface: "bases",
	source: "buttons:bases",
	setup: async (ctx) => {
		await baseLayout(ctx);
		await openBase("Table view")(ctx);
	},
	items: [
		{
			id: "buttons.bases.search-row",
			component: "search-input",
			target: leaf(".bases-search-row"),
			before: async (ctx) => {
				await openBase("Table view")(ctx);
				await click(ctx, leaf(".bases-toolbar-search"));
				await typeIn(ctx, ".workspace-leaf.mod-active .bases-search-row input");
			},
			places: { "clear-x-search-field-base-search-row": "" },
		},
		{
			id: "buttons.bases.properties-search",
			component: "menu",
			target: ".menu:has(.bases-properties-page)",
			before: async (ctx) => {
				await openBase("Cards view")(ctx);
				await click(ctx, leaf(".bases-toolbar-properties-menu"));
				await typeIn(ctx, ".bases-properties-page input");
			},
			places: { "clear-x-search-field-properties-popup-of-a-base": "" },
		},
		{
			id: "buttons.bases.add-formula",
			component: "menu",
			target: ".menu:has(.formula-editor-container)",
			before: async (ctx) => {
				await openBase("Table view")(ctx);
				await click(ctx, leaf(".bases-toolbar-properties-menu"));
				await ctx.js(
					"[...document.querySelectorAll('.menu .bases-toolbar-menu-item, .menu .suggestion-item, .menu [class*=item], .menu button')].find((e) => /^Add formula/.test(e.textContent.trim())).click(); await sleep(800);",
				);
			},
			places: {
				"formula-help-icon-properties-popup-of-a-base-formula-editor":
					".menu .input-row-label .help-icon.clickable-icon",
			},
		},
		{
			id: "buttons.bases.views-search",
			component: "menu",
			target: ".menu:has(.bases-views-page)",
			before: async (ctx) => {
				await openBase("List view")(ctx);
				await click(ctx, leaf(".bases-toolbar-views-menu"));
				await typeIn(ctx, ".bases-views-page input");
			},
			places: { "clear-x-search-field-views-popup-of-a-base": "" },
		},
		{
			id: "buttons.bases.combobox-search",
			component: "suggestion",
			target: ".suggestion-container.combobox",
			before: async (ctx) => {
				await openBase("Table view")(ctx);
				await click(ctx, leaf(".bases-toolbar-filter-menu"));
				await press(ctx, ".menu .combobox-button");
				await typeIn(ctx, ".suggestion-container .search-input-container input");
			},
			places: {
				"clear-x-search-field-of-a-dropdown-list-with-search-dropdown-list-in-a-base-popup": "",
			},
		},
		{
			id: "buttons.bases.filter-group",
			component: "filter-row",
			target: ".menu:has(.filter-group)",
			before: async (ctx) => {
				await openBase("Empty board")(ctx);
				await click(ctx, leaf(".bases-toolbar-filter-menu"));
				await press(ctx, ".menu .text-icon-button, .menu button", "Add filter group");
			},
			places: {
				"remove-group-x-icon-filter-popup-of-a-base": "",
			},
		},
		{
			id: "buttons.bases.new-note",
			component: "popover",
			target: ".bases-new-item-popover",
			before: async (ctx) => {
				await closeOverlays(ctx);
				await ctx.js(
					makeNote(
						"Buttons/New.base",
						'filters:\n  and:\n    - mismatch == "some text"\nviews:\n  - type: table\n    name: New\n    order:\n      - file.name\n',
					),
				);
				await ctx.js(
					"const ws = app.workspace; const l = ws.getMostRecentLeaf(ws.rootSplit); await l.setViewState({ type: 'bases', state: { file: 'Buttons/New.base' }, active: true }); ws.setActiveLeaf(l, { focus: true }); await sleep(1500);",
				);
				await click(ctx, leaf(".bases-toolbar-new-item-menu"));
				await waitFor(ctx, ".bases-new-item-popover");
				const open = await ctx.js<boolean>(
					`${SHOWN} return !!shown('.bases-new-item-popover .metadata-add-button');`,
				);
				if (!open) await press(ctx, ".bases-new-item-popover .metadata-properties-heading");
				await ctx.sleep(600);
			},
			places: {
				"add-property-button-new-note-popover-of-a-base": "",
				"property-type-icon-on-every-property-new-note-popover-of-a-base": "",
				"wrong-type-warning-icon-new-note-popover-of-a-base": "",
			},
		},
	],
	teardown: async (ctx) => {
		await ctx.js(
			"for (const f of app.vault.getFiles()) if (f.path === 'Markdown/Zz.md' || /^Markdown\\/Untitled/.test(f.path)) await app.vault.delete(f); await sleep(300);",
		);
	},
};

/** The open dialog's buttons by their text, and its close button. */
function dialogPlaces(dialog: string, buttons: Record<string, string>): Record<string, Target> {
	return {
		...Object.fromEntries(
			Object.entries(buttons).map(([id, text]) => [
				`${id}-${dialog}`,
				{ sel: ".modal button", text, in: "modal" } as Target,
			]),
		),
		[`close-x-${dialog}`]: {
			sel: ".modal-header-button, .modal-close-button",
			in: "modal",
		},
	};
}

/** A dialog: the whole window in the fixture's picture, the dialog as target. */
function dialog(
	id: string,
	before: (ctx: Ctx) => Promise<void>,
	places: Record<string, Target>,
	extra: Partial<ItemDef> = {},
): ItemDef {
	return {
		id: `buttons.dialog.${id}`,
		component: "modal",
		surface: "modal",
		target: { sel: ".modal", in: "modal" },
		before: async (ctx) => {
			await closeOverlays(ctx);
			await before(ctx);
			await waitFor(ctx, ".modal");
		},
		places,
		...extra,
	};
}

/** Right-clicks the first shown match and picks a menu item. */
async function pickMenu(ctx: Ctx, sel: string, item: string, text = ""): Promise<void> {
	const [x, y, w, h] = await boxOf(ctx, sel, text);
	await ctx.page.mouse.click(x + Math.min(w / 2, 60), y + h / 2, {
		button: "right",
	});
	await ctx.sleep(500);
	await pressItem(ctx, item);
}

async function pressItem(ctx: Ctx, item: string): Promise<void> {
	const at = await ctx.js<[number, number] | null>(
		"const e = [...document.querySelectorAll('.menu .menu-item')].find((x) => x.getClientRects().length && x.textContent.trim().startsWith(arg)); if (!e) return null; e.scrollIntoView({ block: 'nearest' }); await sleep(150); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2];",
		item,
	);
	if (!at)
		throw new Error(
			`no menu item ${item}: ${await ctx.js("return [...document.querySelectorAll('.menu .menu-item')].map((e) => e.textContent.trim()).join(' | ').slice(0, 600);")}`,
		);
	await ctx.page.mouse.click(at[0], at[1]);
	await ctx.sleep(600);
}

/** Puts the caret in the line that starts with the text and right-clicks there. */
async function editorMenu(ctx: Ctx, line: string, item: string): Promise<void> {
	const at = await ctx.js<[number, number] | null>(
		"const e = app.workspace.activeEditor.editor; e.focus(); const n = e.getValue().split('\\n').findIndex((l) => l.includes(arg)); if (n < 0) return null; const ch = e.getLine(n).indexOf(arg) + 2; e.setCursor({ line: n, ch }); e.scrollIntoView({ from: { line: n, ch }, to: { line: n, ch } }, true); await sleep(500); const c = e.cm.coordsAtPos(e.posToOffset({ line: n, ch })); return [c.left + 2, (c.top + c.bottom) / 2];",
		line,
	);
	if (!at) throw new Error(`no line with ${line}`);
	await ctx.page.mouse.click(at[0], at[1], { button: "right" });
	await ctx.sleep(500);
	await pressItem(ctx, item);
}

const dialogs: Scene = {
	id: "buttons.dialogs",
	surface: "modal",
	source: "buttons:dialogs",
	setup: async (ctx) => {
		await baseLayout(ctx);
		await ctx.js(
			`app.vault.setConfig('trashOption', 'local'); app.vault.setConfig('promptDelete', true); app.vault.setConfig('alwaysUpdateLinks', false); ${makeNote("Buttons/Renamed.md", "# Renamed\n\nA line. ^my-block\n")} ${makeNote("Buttons/Linker.md", "# Linker\n\nLinks to [[Renamed]] and [[Renamed#Renamed]] and [[Renamed#^my-block]].\n")} ${makeNote("Buttons/Web image.md", "# Web image\n\n![web](https://obsidian.md/images/obsidian-logo-gradient.svg)\n")} await sleep(1500);`,
		);
	},
	items: [
		dialog(
			"export-pdf",
			async (ctx) => {
				await ctx.open("Markdown/Kitchen sink.md", "live");
				await ctx.command("workspace:export-pdf");
				await ctx.sleep(600);
			},
			{ "export-to-pdf-button-export-to-pdf-dialog": ".modal button.mod-cta" },
		),
		dialog(
			"change-property-type",
			async (ctx) => {
				await ctx.open("Markdown/Gaps.md", "live");
				await ctx.sleep(600);
				await press(
					ctx,
					".workspace-leaf.mod-active [data-property-key='mismatch'] .metadata-property-warning-icon",
				);
			},
			dialogPlaces("change-property-type-dialog", {
				"update-button": "Update",
				"cancel-button": "Cancel",
			}),
		),
		dialog(
			"update-links",
			async (ctx) => {
				await ctx.js(
					"app.fileManager.renameFile(app.vault.getAbstractFileByPath('Buttons/Renamed.md'), 'Buttons/Renamed again.md'); await sleep(1200);",
				);
			},
			dialogPlaces("update-links-dialog", {
				"always-update-button": "Always update",
				"just-once-button": "Just once",
				"do-not-update-button": "Do not update",
			}),
		),
		dialog(
			"delete-file",
			async (ctx) => {
				await ctx.js(
					"app.fileManager.promptForDeletion(app.vault.getAbstractFileByPath('Markdown/Gaps.md')); await sleep(400);",
				);
			},
			dialogPlaces("delete-file-dialog", {
				"delete-button": "Delete",
				"cancel-button": "Cancel",
			}),
		),
		dialog(
			"delete-folder",
			async (ctx) => {
				await ctx.js(
					"app.fileManager.promptForDeletion(app.vault.getAbstractFileByPath('Graph')); await sleep(400);",
				);
			},
			dialogPlaces("delete-folder-dialog", {
				"delete-button": "Delete",
				"cancel-button": "Cancel",
			}),
		),
		dialog(
			"merge-file",
			async (ctx) => {
				await ctx.open("Markdown/Links.md", "live");
				await ctx.command("note-composer:merge-file");
				await ctx.sleep(600);
				await ctx.page.keyboard.type("Headings", { delay: 30 });
				await ctx.sleep(500);
				await ctx.page.keyboard.press("Enter");
				await ctx.sleep(600);
			},
			dialogPlaces("merge-file-dialog", {
				"merge-button": "Merge",
				"cancel-button": "Cancel",
			}),
		),
		dialog(
			"download-attachments",
			async (ctx) => {
				await ctx.open("Buttons/Web image.md", "live");
				await ctx.command("editor:download-attachments");
				await ctx.sleep(600);
			},
			dialogPlaces("download-attachments-dialog", {
				"download-button": "Download",
				"cancel-button": "Cancel",
			}),
		),
		dialog(
			"merge-property",
			async (ctx) => {
				await showPane(ctx, "all-properties");
				await ctx.js(
					"const l = app.workspace.getLeavesOfType('all-properties')[0]; l.view.containerEl.querySelector('.search-input-clear-button')?.click(); await sleep(500);",
				);
				await pickMenu(ctx, `${pane("all-properties")} .tree-item-inner`, "Rename", "status");
				await ctx.page.keyboard.press("Control+a");
				await ctx.page.keyboard.type("title", { delay: 30 });
				await ctx.page.keyboard.press("Enter");
				await ctx.sleep(800);
			},
			dialogPlaces("merge-property-dialog", {
				"save-button": "Save",
				"cancel-button": "Cancel",
			}),
		),
		dialog(
			"rename-heading",
			async (ctx) => {
				await ctx.open("Buttons/Linker.md", "live");
				await editorMenu(ctx, "# Linker", "Rename this heading");
			},
			dialogPlaces("rename-heading-dialog", {
				"save-button": "Save",
				"cancel-button": "Cancel",
			}),
		),
		dialog(
			"rename-block-id",
			async (ctx) => {
				await ctx.js(makeNote("Buttons/Block.md", "# Block\n\nA line. ^my-block\n"));
				await ctx.open("Buttons/Block.md", "live");
				await ctx.sleep(600);
				await editorMenu(ctx, "^my-block", "Rename this block");
			},
			dialogPlaces("rename-block-id-dialog", {
				"save-button": "Save",
				"cancel-button": "Cancel",
			}),
		),
		dialog(
			"note-title",
			async (ctx) => {
				await ctx.open("Markdown/Links.md", "live");
				await press(
					ctx,
					".workspace-leaf.mod-active .view-header .clickable-icon[aria-label='More options']",
				);
				await pressItem(ctx, "Rename");
			},
			dialogPlaces("note-title-dialog", {
				"save-button": "Save",
				"cancel-button": "Cancel",
			}),
		),
	],
	teardown: async (ctx) => {
		await ctx.js(
			"app.vault.setConfig('alwaysUpdateLinks', true); for (const p of ['Buttons/Renamed.md', 'Buttons/Renamed again.md']) { const f = app.vault.getAbstractFileByPath(p); if (f) await app.vault.delete(f); } await sleep(300);",
		);
	},
};

const CANVAS = "Buttons/Board.canvas";
const boardJson = JSON.stringify({
	nodes: [
		{
			id: "t1",
			type: "text",
			text: "A text card",
			x: 0,
			y: 0,
			width: 240,
			height: 120,
		},
		{
			id: "f1",
			type: "file",
			file: "Markdown/Headings.md",
			x: 280,
			y: 0,
			width: 300,
			height: 300,
		},
		{
			id: "f2",
			type: "file",
			file: "Markdown/Code.md",
			x: 620,
			y: 0,
			width: 340,
			height: 400,
		},
		{
			id: "f3",
			type: "file",
			file: "Markdown/Gaps.md",
			x: -380,
			y: 0,
			width: 340,
			height: 400,
		},
		{
			id: "b1",
			type: "file",
			file: "Base.base",
			x: -380,
			y: 440,
			width: 500,
			height: 260,
		},
		{
			id: "p1",
			type: "file",
			file: "Attachments/sample.pdf",
			x: 160,
			y: 440,
			width: 420,
			height: 300,
		},
		{
			id: "g1",
			type: "group",
			label: "Group",
			x: 620,
			y: 440,
			width: 300,
			height: 220,
		},
	],
	edges: [],
});
/** Opens the board with one card selected (and in the middle). */
async function board(ctx: Ctx, card = "", zoom = true): Promise<void> {
	await closeOverlays(ctx);
	await ctx.js(
		`${makeNote(CANVAS, boardJson)} await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath(${JSON.stringify(CANVAS)})); await sleep(1200); const c = app.workspace.activeLeaf.view.canvas; c.deselectAll(); if (arg[0]) { c.selectOnly(c.nodes.get(arg[0])); if (arg[1]) c.zoomToSelection(); } else c.zoomToFit(); await sleep(1500);`,
		[card, zoom],
	);
}
/** Right-clicks a card and picks from its menu. */
async function cardMenu(ctx: Ctx, card: string, item: string, label = false): Promise<void> {
	await board(ctx);
	const at = await ctx.js<[number, number]>(
		"const n = app.workspace.activeLeaf.view.canvas.nodes.get(arg[0]); const r = (arg[1] ? n.labelEl : n.nodeEl).getBoundingClientRect(); return [r.x + Math.min(r.width / 2, 40), r.y + Math.min(r.height / 2, 30)];",
		[card, label],
	);
	if (!label) {
		await ctx.page.mouse.click(at[0], at[1]);
		await ctx.sleep(300);
	}
	await ctx.page.mouse.click(at[0], at[1], { button: "right" });
	await ctx.sleep(500);
	await pressItem(ctx, item);
}
/** A prompt's clear button after typing. */
function promptClear(id: string, place: string, before: (ctx: Ctx) => Promise<void>): ItemDef {
	return {
		id: `buttons.prompt-clear.${id}`,
		component: "prompt",
		surface: "prompt",
		target: ".prompt",
		before: async (ctx) => {
			await closeOverlays(ctx);
			await before(ctx);
			await waitFor(ctx, ".prompt");
			await ctx.page.keyboard.type("e", { delay: 40 });
			await ctx.sleep(600);
		},
		places: { [place]: ".prompt .search-input-clear-button" },
	};
}

/** Prompts a command opens, for their pictures (their pages are in the official set, without typing). */
const commandPrompts: Scene = {
	id: "buttons.command-prompts",
	surface: "prompt",
	source: "buttons:command-prompts",
	setup: baseLayout,
	items: (
		[
			["theme:switch", "change-theme-prompt"],
			["command-palette:open", "command-palette"],
			["note-composer:extract-heading", "extract-to-note-prompt"],
			["insert-template", "insert-template-prompt"],
			["canvas:jump-to-group", "jump-to-group-prompt"],
			["workspaces:load", "load-workspace-layout-prompt"],
			["note-composer:merge-file", "merge-note-prompt"],
			["file-explorer:move-file", "move-file-prompt"],
			["app:open-another-vault", "open-vault-prompt"],
			["switcher:open", "quick-switcher"],
			["workspaces:save-and-load", "save-and-load-another-layout-prompt"],
		] as const
	).map(([command, place]) =>
		promptClear(place, `clear-x-${place}`, async (ctx) => {
			if (command.startsWith("canvas:")) await board(ctx);
			else await ctx.open("Markdown/Headings.md", "live");
			await ctx.js(
				"const e = app.workspace.activeEditor?.editor; if (e) { e.focus(); e.setCursor({ line: e.getValue().split('\\n').findIndex((l) => l.startsWith('#')), ch: 3 }); } await sleep(200);",
			);
			await ctx.command(command);
			await ctx.sleep(500);
		}),
	),
};

const canvas: Scene = {
	id: "buttons.canvas",
	surface: "canvas",
	source: "buttons:canvas",
	setup: async (ctx) => {
		await baseLayout(ctx);
	},
	items: [
		promptClear("add-note", "clear-x-add-note-to-canvas-prompt", async (ctx) => {
			await board(ctx);
			await press(ctx, ".canvas-card-menu-button:nth-child(2)");
		}),
		promptClear("add-media", "clear-x-add-media-to-canvas-prompt", async (ctx) => {
			await board(ctx);
			await press(ctx, ".canvas-card-menu-button:nth-child(3)");
		}),
		promptClear("swap-file", "clear-x-swap-file-on-a-canvas-card-prompt", (ctx) =>
			cardMenu(ctx, "f1", "Swap file"),
		),
		promptClear("group-background", "clear-x-canvas-group-background-prompt", async (ctx) => {
			await board(ctx, "g1");
			await press(ctx, ".canvas-menu .clickable-icon[aria-label*='background' i]");
			if (await ctx.js<number>("return document.querySelectorAll('.menu').length;"))
				await pressItem(ctx, "Set background");
		}),
		promptClear("narrow-heading", "clear-x-narrow-to-heading-prompt", (ctx) =>
			cardMenu(ctx, "f1", "Narrow to heading"),
		),
		promptClear("narrow-block", "clear-x-narrow-to-block-prompt", (ctx) =>
			cardMenu(ctx, "f1", "Narrow to block"),
		),
		promptClear("base-view", "clear-x-base-view-on-a-canvas-card-prompt", (ctx) =>
			cardMenu(ctx, "b1", "Pin view", true),
		),
		dialog(
			"enter-url",
			async (ctx) => {
				await board(ctx);
				const [x, y, w, h] = await boxOf(ctx, ".workspace-leaf.mod-active .canvas-wrapper");
				await ctx.page.mouse.click(x + w - 60, y + h / 2 + 60, {
					button: "right",
				});
				await ctx.sleep(500);
				await pressItem(ctx, "Add web page");
			},
			dialogPlaces("enter-url-dialog", {
				"save-button": "Save",
				"cancel-button": "Cancel",
			}),
		),
		dialog(
			"convert-to-file",
			(ctx) => cardMenu(ctx, "t1", "Convert to file"),
			dialogPlaces("convert-to-file-dialog", {
				"save-button": "Save",
				"cancel-button": "Cancel",
			}),
		),
		{
			id: "buttons.canvas.copy-code",
			component: "code-block",
			pointer: true,
			pseudo: ["hover"],
			state: "hover",
			target: ".markdown-embed-content pre",
			before: async (ctx) => {
				await board(ctx, "f2");
				await hover(ctx, ".markdown-embed-content pre");
			},
			places: {
				"copy-code-button-note-card-on-a-canvas": ".markdown-embed-content pre .copy-code-button",
			},
		},
		{
			id: "buttons.canvas.wrong-type",
			component: "property",
			target: ".canvas-node-content:has(.metadata-property-warning-icon)",
			before: (ctx) => board(ctx, "f3"),
			places: {
				"wrong-type-warning-icon-note-card-on-a-canvas":
					".canvas-node-content [data-property-key='mismatch'] .metadata-property-warning-icon",
			},
		},
		{
			id: "buttons.canvas.pdf-card",
			component: "canvas-node",
			target: ".canvas-node:has(.pdf-embed)",
			before: async (ctx) => {
				await board(ctx, "p1");
				await waitFor(ctx, ".canvas-node .pdf-embed .pdf-toolbar", 10000);
			},
			places: {
				"save-pdf-location-icon-pdf-in-a-canvas-card":
					".canvas-node-content.pdf-embed .pdf-toolbar-right > .clickable-icon:last-child",
			},
		},
	],
};

/** Prompts of the editor and the app, with something typed. */
const prompts: Scene = {
	id: "buttons.prompts",
	surface: "prompt",
	source: "buttons:prompts",
	setup: baseLayout,
	items: [
		promptClear("extract-selection", "clear-x-extract-selection-prompt", async (ctx) => {
			await ctx.open("Markdown/Links.md", "live");
			await ctx.js(
				"const e = app.workspace.activeEditor.editor; e.focus(); const n = e.getValue().split('\\n').findIndex((l) => l.startsWith('Resolved')); e.setSelection({ line: n, ch: 0 }, { line: n + 2, ch: 3 }); await sleep(300);",
			);
			await ctx.command("note-composer:split-file");
		}),
		promptClear("swap-image", "clear-x-swap-embedded-image-prompt", async (ctx) => {
			await ctx.js(makeNote("Buttons/Image.md", "# Image\n\n![[sample-image.png]]\n"));
			await ctx.open("Buttons/Image.md", "live");
			await ctx.sleep(800);
			await pickMenu(ctx, ".workspace-leaf.mod-active .image-embed img", "Swap file");
		}),
		promptClear("callout-type", "clear-x-callout-type-prompt", async (ctx) => {
			await ctx.open("Markdown/Callouts.md", "live");
			await ctx.sleep(600);
			const [x, y, , h] = await boxOf(ctx, ".workspace-leaf.mod-active .callout-title");
			await ctx.page.mouse.click(x + 50, y + h / 2, { button: "right" });
			await ctx.sleep(500);
			await pressItem(ctx, "Callout type");
			await ctx.sleep(400);
			await pressItem(ctx, "Other");
		}),
	],
};

/** Opens a Settings page in the settings window, at the top. */
const tab = async (ctx: Ctx, id: string): Promise<void> => {
	await closeOverlays(ctx);
	await ctx.js(
		"cap.clearSettingsSearch(); const t = app.setting.activeTab; if (t?.id === arg) app.setting.openTabById('hotkeys'); app.setting.openTabById(arg); await sleep(800);",
		id,
	);
};
/** The row with this name on the open page. */
const row = (name: string, sel: string): Target => ({
	sel: `.vertical-tab-content .setting-item[data-cap-row=${JSON.stringify(name)}] ${sel}`,
});
/** Marks a row so it can be named in a selector, and brings it into view. */
async function markRow(ctx: Ctx, name: string): Promise<string> {
	const ok = await ctx.js<boolean>(
		"const e = [...document.querySelectorAll('.vertical-tab-content .setting-item')].find((x) => x.querySelector('.setting-item-name')?.textContent.trim().startsWith(arg)); if (!e) return false; e.dataset.capRow = arg; e.scrollIntoView({ block: 'center' }); await sleep(300); return true;",
		name,
	);
	if (!ok) throw new Error(`no row ${name}`);
	return `.vertical-tab-content .setting-item[data-cap-row=${JSON.stringify(name)}]`;
}
const PAGE: Target = ".modal.mod-settings";
function settingsItem(
	id: string,
	page: string,
	before: (ctx: Ctx) => Promise<void>,
	places: Record<string, Target>,
	extra: Partial<ItemDef> = {},
): ItemDef {
	return {
		id: `buttons.settings.${id}`,
		component: "settings-page",
		surface: "settings",
		target: PAGE,
		before: async (ctx) => {
			await tab(ctx, page);
			await before(ctx);
		},
		places,
		...extra,
	};
}
/** A row's dropdown set to its other value, so its Relaunch button shows; put back by `undo`. */
async function choose(ctx: Ctx, sel: string, index: number): Promise<void> {
	await ctx.js(
		`${SHOWN} const e = shown(arg[0]); window.__capWas ??= {}; window.__capWas[arg[0]] ??= e.value; e.selectedIndex = arg[1]; e.dispatchEvent(new Event('change', { bubbles: true })); await sleep(500);`,
		[sel, index],
	);
}
const typeFilter = (id: string, page: string, place: string): ItemDef =>
	settingsItem(
		id,
		page,
		(ctx) => typeIn(ctx, ".vertical-tab-content .setting-group-search input"),
		{
			[place]: ".vertical-tab-content .setting-group-search .search-input-clear-button",
		},
	);
/** Picks the first suggestion in a row's file field. */
const fileField = (id: string, page: string, name: string, place: string): ItemDef =>
	settingsItem(
		id,
		page,
		async (ctx) => {
			if (page === "file")
				await ctx.js(
					"const e = [...document.querySelectorAll('.vertical-tab-content select')].find((x) => [...x.options].some((o) => o.value === 'file')); e.value = 'file'; e.dispatchEvent(new Event('change', { bubbles: true })); await sleep(700);",
				);
			const r = await markRow(ctx, name);
			await press(ctx, `${r} .combobox-button`);
			await waitFor(ctx, ".suggestion-container .suggestion-item");
			await press(ctx, ".suggestion-container .suggestion-item");
			await ctx.sleep(600);
			await markRow(ctx, name);
		},
		{ [place]: row(name, ".combobox-clear-button") },
	);

const settings: Scene = {
	id: "buttons.settings",
	surface: "settings",
	source: "buttons:settings",
	window: "popout",
	opener: settingsWindow("about"),
	setup: async (ctx) => {
		await ctx.sleep(500);
	},
	items: [
		settingsItem(
			"language",
			"about",
			async (ctx) => choose(ctx, `${await markRow(ctx, "Language")} select`, 1),
			{
				"relaunch-button-language-row-settings-general": row("Language", "button"),
			},
		),
		settingsItem(
			"version-relaunch",
			"about",
			async (ctx) => {
				await ctx.js(
					"for (const e of new Set([window.opener?.electron, window.electron])) if (e) { const ipc = e.ipcRenderer; ipc.__capSync ??= ipc.sendSync; ipc.sendSync = (c, ...a) => (c === 'update' ? 'update-downloaded' : ipc.__capSync(c, ...a)); } app.setting.activeTab.update?.(); await sleep(900); for (const e of new Set([window.opener?.electron, window.electron])) if (e?.ipcRenderer.__capSync) e.ipcRenderer.sendSync = e.ipcRenderer.__capSync;",
				);
				await markRow(ctx, "Version");
			},
			{ "relaunch-button-version-row-settings-general": row("Version", "button") },
			{ synthetic: "the app is told that an update has downloaded" },
		),
		settingsItem(
			"hardware",
			"about",
			async (ctx) => {
				await choose(ctx, `${await markRow(ctx, "Language")} select`, 0);
				await ctx.js(
					"const e = [...document.querySelectorAll('.vertical-tab-content select')].find((x) => [...x.options].some((o) => o.value === 'en')); if (e) { e.value = 'en'; e.dispatchEvent(new Event('change', { bubbles: true })); } await sleep(300);",
				);
				const r = await markRow(ctx, "Hardware acceleration");
				await press(ctx, `${r} .checkbox-container`);
			},
			{
				"relaunch-button-hardware-acceleration-row-settings-general": row(
					"Hardware acceleration",
					"button",
				),
			},
		),
		settingsItem(
			"window-frame",
			"interface",
			async (ctx) => {
				await choose(ctx, `${await markRow(ctx, "Window frame style")} select`, 1);
				await markRow(ctx, "Window frame style");
			},
			{
				"relaunch-button-window-frame-style-row-settings-interface": row(
					"Window frame style",
					"button",
				),
			},
		),
		settingsItem(
			"config-folder",
			"file",
			async (ctx) => {
				const r = await markRow(ctx, "Override config folder");
				await press(ctx, `${r} input`);
				await ctx.page.keyboard.type(".obsidian-other", { delay: 30 });
				await ctx.sleep(800);
				await markRow(ctx, "Override config folder");
			},
			{
				"relaunch-button-override-config-folder-row-settings-files-and-links": row(
					"Override config folder",
					"button",
				),
			},
		),
		settingsItem(
			"app-icon",
			"appearance",
			async (ctx) => {
				await ctx.js(
					"const data = require('fs').readFileSync(require('path').join(app.vault.adapter.basePath, 'Attachments/sample-image.png')); electron.ipcRenderer.sendSync('set-icon', 'icon.png', data); app.setting.activeTab.update?.(); await sleep(700);",
				);
				await markRow(ctx, "Custom app icon");
			},
			{
				"restore-default-icon-custom-app-icon-row-settings-appearance": row(
					"Custom app icon",
					".extra-setting-button",
				),
			},
			{
				note: "The icon is set through the app's own call behind the Choose button (no file dialog).",
			},
		),
		settingsItem(
			"app-icon-relaunch",
			"appearance",
			async (ctx) => {
				const r = await markRow(ctx, "Custom app icon");
				await press(ctx, `${r} .extra-setting-button`);
				await markRow(ctx, "Custom app icon");
			},
			{
				"relaunch-button-custom-app-icon-row-settings-appearance": row(
					"Custom app icon",
					"button.mod-cta",
				),
			},
		),
		fileField(
			"file-to-open",
			"file",
			"File to open",
			"clear-x-in-the-field-settings-files-and-links",
		),
		fileField(
			"composer-template",
			"note-composer",
			"Template file location",
			"clear-x-in-the-field-settings-note-composer",
		),
		fileField(
			"unique-template",
			"zk-prefixer",
			"Template file location",
			"clear-x-in-the-field-settings-unique-note-creator",
		),
		typeFilter("filter-keychain", "keychain", "clear-x-search-field-of-the-list-settings-keychain"),
		typeFilter(
			"filter-page-preview",
			"page-preview",
			"clear-x-search-field-of-the-list-settings-page-preview",
		),
		typeFilter(
			"filter-core-plugins",
			"plugins",
			"clear-x-search-field-of-the-list-settings-core-plugins",
		),
		settingsItem(
			"filter-community-plugins",
			"community-plugins",
			(ctx) =>
				typeIn(
					ctx,
					".vertical-tab-content .setting-group-search input, .vertical-tab-content .search-input-container input",
				),
			{ "clear-x-search-field-of-the-list-settings-community-plugins": "" },
		),
		settingsItem("search-more", "about", (ctx) => typeIn(ctx, ".vertical-tab-header input", "e"), {
			"show-more-results-row-settings-window-search-results": "",
		}),
		settingsItem(
			"pinned-command",
			"command-palette",
			async (ctx) => {
				await press(ctx, ".vertical-tab-content .clickable-icon[aria-label^='Add a command']");
				await waitFor(ctx, ".prompt");
				await ctx.page.keyboard.type("toggle bold", { delay: 30 });
				await ctx.sleep(500);
				await ctx.page.keyboard.press("Enter");
				await ctx.sleep(900);
			},
			{ "remove-x-icon-on-a-list-row-settings-command-palette": "" },
		),
		{
			...promptClear("add-command", "clear-x-add-command-prompt", async (ctx) => {
				await tab(ctx, "command-palette");
				await press(ctx, ".vertical-tab-content .clickable-icon[aria-label^='Add a command']");
			}),
		},
		settingsItem(
			"fonts",
			"appearance",
			async (ctx) => {
				await ctx.js(
					"app.vault.setConfig('interfaceFontFamily', 'Liberation Sans,DejaVu Sans'); await sleep(300);",
				);
				const r = await markRow(ctx, "Interface font");
				await press(ctx, r);
				await ctx.sleep(900);
			},
			{ "remove-x-icon-on-a-font-row-settings-appearance-font": "" },
		),
		settingsItem(
			"fonts-search",
			"appearance",
			async (ctx) => {
				const r = await markRow(ctx, "Interface font");
				await press(ctx, r);
				await ctx.sleep(900);
				await typeIn(ctx, ".setting-page-content .search-input-container input", "a");
				// (The fonts stay out of the other pages.)
				await ctx.js("app.vault.setConfig('interfaceFontFamily', ''); await sleep(300);");
			},
			{ "clear-x-search-field-settings-appearance-font": "" },
		),
		settingsItem(
			"excluded",
			"file",
			async (ctx) => {
				await ctx.js(
					"app.vault.setConfig('userIgnoreFilters', ['Migration/']); app.setting.activeTab.update?.(); await sleep(500);",
				);
				await press(ctx, await markRow(ctx, "Excluded files"));
				await ctx.sleep(900);
			},
			{
				"remove-x-icon-on-an-excluded-folder-or-file-settings-files-and-links-excluded-files": "",
			},
		),
		settingsItem(
			"ribbon",
			"interface",
			async (ctx) => {
				await press(ctx, await markRow(ctx, "Ribbon menu configuration"));
				await ctx.sleep(900);
			},
			{
				"remove-x-icon-on-a-ribbon-row-settings-interface-ribbon-menu-configuration": "",
			},
		),
		settingsItem(
			"spellcheck",
			"editor",
			async (ctx) => {
				await ctx.js(
					"app.vault.setConfig('spellcheck', true); app.setSpellcheckLanguages(['en-US', 'de']); app.setting.activeTab.update?.(); await sleep(700);",
				);
				await markRow(ctx, "Spellcheck languages");
			},
			{
				"restore-default-icon-spellcheck-languages-row-settings-editor": row(
					"Spellcheck languages",
					".setting-restore-hotkey-button",
				),
				"remove-x-on-every-language-settings-editor": row(
					"Spellcheck languages",
					".setting-hotkey-icon:not(.setting-delete-hotkey)",
				),
			},
		),
		dialog(
			"clear-web-viewer-data",
			async (ctx) => {
				await tab(ctx, "webviewer");
				await press(ctx, `${await markRow(ctx, "Web viewer data")} button`);
			},
			dialogPlaces("clear-web-viewer-data-dialog", {
				"clear-data-button": "Clear data",
				"cancel-button": "Cancel",
			}),
		),
		dialog(
			"clear-history",
			async (ctx) => {
				await tab(ctx, "file-recovery");
				await press(ctx, `${await markRow(ctx, "Clear history")} button`);
			},
			dialogPlaces("clear-history-dialog", {
				"clear-button": "Clear",
				"cancel-button": "Cancel",
			}),
		),
		dialog(
			"log-in",
			async (ctx) => {
				await tab(ctx, "about");
				await press(ctx, `${await markRow(ctx, "Your account")} button`);
			},
			dialogPlaces("log-in-dialog", {
				"log-in-button": "Log in",
				"cancel-button": "Cancel",
			}),
		),
		dialog(
			"commercial-license",
			async (ctx) => {
				await tab(ctx, "about");
				await press(ctx, `${await markRow(ctx, "Commercial license")} button`);
			},
			dialogPlaces("commercial-license-dialog", {
				"activate-button": "Activate",
				"cancel-button": "Cancel",
			}),
		),
		dialog(
			"command-line",
			async (ctx) => {
				await tab(ctx, "about");
				const r = await markRow(ctx, "Command line interface");
				if (
					await ctx.js<boolean>(
						"return document.querySelector(arg).classList.contains('is-enabled');",
						`${r} .checkbox-container`,
					)
				)
					await press(ctx, `${r} .checkbox-container`);
				await press(ctx, `${r} .checkbox-container`);
			},
			dialogPlaces("command-line-interface-dialog", {
				"register-button": "Register",
				"skip-button": "Skip",
			}),
		),
		dialog(
			"add-secret",
			async (ctx) => {
				await tab(ctx, "keychain");
				await press(ctx, ".vertical-tab-content .clickable-icon[aria-label='Add secret']");
				await ctx.page.keyboard.type("sample-secret", { delay: 20 });
			},
			{
				...dialogPlaces("add-secret-dialog", {
					"save-button": "Save",
					"cancel-button": "Cancel",
				}),
				"show-or-hide-secret-icon-add-secret-dialog": {
					sel: ".extra-setting-button",
					in: "modal",
				},
			},
		),
		settingsItem(
			"keychain",
			"keychain",
			async (ctx) => {
				await ctx.js(
					"app.secretStorage.setSecret('sample-secret', 'not a real secret'); app.secretStorage.setSecret('second-secret', 'not a real secret'); await sleep(300); app.setting.openTabById('hotkeys'); app.setting.openTabById('keychain'); await sleep(700);",
				);
			},
			{
				"edit-secret-icon-on-a-secret-row-settings-keychain": "",
				"delete-icon-on-a-secret-row-settings-keychain": "",
			},
		),
		dialog(
			"edit-secret",
			async (ctx) => {
				await tab(ctx, "keychain");
				await press(ctx, ".vertical-tab-content .clickable-icon[aria-label='Edit secret']");
			},
			{
				...dialogPlaces("edit-secret-dialog", {
					"save-button": "Save",
					"cancel-button": "Cancel",
				}),
				"show-or-hide-secret-icon-edit-secret-dialog": {
					sel: ".extra-setting-button",
					in: "modal",
				},
			},
		),
	],
	teardown: async (ctx) => {
		await ctx.js(
			"for (const k of ['interfaceFontFamily', 'textFontFamily']) app.vault.setConfig(k, ''); app.vault.setConfig('userIgnoreFilters', null); app.setSpellcheckLanguages(null); app.internalPlugins.getPluginById('command-palette').instance.options.pinned = []; localStorage.removeItem(app.appId + '-config'); localStorage.removeItem('language'); await sleep(200);",
		);
	},
};

/** Settings inside the main window, at a page (the community browsers then open in it too). */
async function inWindowSettings(ctx: Ctx, page: string): Promise<void> {
	await closeOverlays(ctx);
	await ctx.js(
		"app.vault.setConfig('settingsPopoutWindow', false); await sleep(200); app.setting.open(); cap.clearSettingsSearch(); app.setting.openTabById('hotkeys'); app.setting.openTabById(arg); await sleep(800);",
		page,
	);
}
async function browser(ctx: Ctx, kind: "plugin" | "theme"): Promise<void> {
	await inWindowSettings(ctx, kind === "plugin" ? "community-plugins" : "appearance");
	await press(ctx, ".vertical-tab-content button", kind === "plugin" ? "Browse" : "Manage");
	await ctx.sleep(1500);
}
async function browse(ctx: Ctx, kind: "plugin" | "theme", name = ""): Promise<void> {
	await browser(ctx, kind);
	await waitFor(ctx, ".community-item", 20000);
	if (name) await pickListed(ctx, name);
}
async function pickListed(ctx: Ctx, name: string): Promise<void> {
	await ctx.js(
		"const i = document.querySelector('.mod-community-modal input[type=search], .mod-community-modal .search-input-container input'); i.value = arg === 'Default' ? '' : arg; i.dispatchEvent(new Event('input', { bubbles: true })); await sleep(1500); [...document.querySelectorAll('.community-item')].find((e) => e.querySelector('.community-item-name')?.textContent.trim().startsWith(arg))?.click(); for (let t = 0; t < 80 && !document.querySelector('.community-modal-button-container button'); t++) await sleep(150); await sleep(2500);",
		name,
	);
}
const BUTTONS: Target = { sel: ".community-modal-button-container", in: "modal" };
const button = (text: string): Target => ({
	sel: ".community-modal-button-container button",
	text,
	in: "modal",
});
const OFFLINE =
	"const ses = window.require('@electron/remote').session.defaultSession; await ses.setProxy({ proxyRules: 'http://127.0.0.1:9' }); await ses.closeAllConnections();";
const ONLINE =
	"const ses = window.require('@electron/remote').session.defaultSession; await ses.setProxy({ mode: 'system' }); await ses.closeAllConnections();";
const FAKE_ID = "obsidian-style-settings";
const LIST = { sel: ".community-item", keep: 6, keepAlso: ".is-selected, [data-capture-state]" };
const pluginPage = (
	id: string,
	before: (ctx: Ctx) => Promise<void>,
	places: Record<string, Target>,
	extra: Partial<ItemDef> = {},
): ItemDef => ({
	id: `buttons.community.${id}`,
	component: "community-browser",
	surface: "community-browser",
	target: BUTTONS,
	before,
	places,
	...extra,
});

/** Runs first: the lists are kept in memory for five minutes once they have loaded. */
const communityOffline: Scene = {
	id: "buttons.community-offline",
	surface: "community-browser",
	source: "buttons:community-browsers",
	setup: async (ctx) => {
		await baseLayout(ctx);
	},
	items: [
		...(["theme", "plugin"] as const).map(
			(kind): ItemDef => ({
				id: `buttons.community.${kind}s-offline`,
				component: "community-browser",
				surface: "community-browser",
				target: { sel: ".mod-community-modal", in: "modal" },
				before: async (ctx) => {
					await ctx.js(OFFLINE);
					await browser(ctx, kind);
					await waitFor(ctx, ".mod-community-modal .button-container button", 40000);
				},
				places: { [`retry-button-community-${kind}s-browser`]: "" },
				note: "The list download fails (the app's network goes through a dead proxy for this).",
			}),
		),
	],
	teardown: async (ctx) => {
		await ctx.js(ONLINE);
		await ctx.js(
			"app.setting.close(); app.vault.setConfig('settingsPopoutWindow', true); await sleep(300);",
		);
	},
};

const community: Scene = {
	id: "buttons.community",
	surface: "community-browser",
	source: "buttons:community-browsers",
	setup: async (ctx) => {
		await baseLayout(ctx);
	},
	items: [
		...(["plugin", "theme"] as const).map(
			(kind): ItemDef => ({
				id: `buttons.community.${kind}s-search`,
				component: "community-browser",
				surface: "community-browser",
				target: { sel: ".mod-community-modal", in: "modal" },
				trim: LIST,
				before: async (ctx) => {
					await browse(ctx, kind);
					await typeIn(ctx, ".mod-community-modal .search-input-container input", "wind");
				},
				places: {
					[`close-x-community-${kind}s-browser`]: {
						sel: ".modal-header-button",
						in: "modal",
					},
					[`clear-x-search-field-community-${kind}s-browser`]: {
						sel: ".search-input-clear-button",
						in: "modal",
					},
				},
				note: "Settings inside the main window (not their own): the browser is a dialog there, with a close button.",
			}),
		),
		pluginPage("plugin-enabled", (ctx) => browse(ctx, "plugin", "Style Settings"), {
			"uninstall-button-community-plugins-browser-plugin-page": button("Uninstall"),
			"copy-share-link-button-community-plugins-browser-plugin-page": button("Copy share link"),
		}),
		pluginPage(
			"plugin-update",
			async (ctx) => {
				// The installed copy claims to be an older version, so the real update check finds one.
				await ctx.js(
					"window.__capVersion ??= app.plugins.manifests[arg].version; app.plugins.manifests[arg].version = '1.0.0'; await app.plugins.checkForUpdates(); await sleep(500);",
					FAKE_ID,
				);
				await browse(ctx, "plugin", "Style Settings");
			},
			{
				"update-button-community-plugins-browser-plugin-page": button("Update"),
				"options-button-community-plugins-browser-plugin-page": button("Options"),
				"hotkeys-button-community-plugins-browser-plugin-page": button("Hotkeys"),
				"disable-button-community-plugins-browser-plugin-page": button("Disable"),
			},
			{
				note: "The installed plugin claims version 1.0.0, so Obsidian's own update check offers the newer one.",
			},
		),
		pluginPage("plugin-donate", (ctx) => browse(ctx, "plugin", "Advanced Tables"), {
			"donate-button-community-plugins-browser-plugin-page": button("Donate"),
		}),
		dialog(
			"donate",
			async (ctx) => {
				await browse(ctx, "plugin", "Advanced Tables");
				await press(ctx, ".community-modal-button-container button", "Donate");
			},
			dialogPlaces("donate-dialog", { "done-button": "Done" }),
		),
		{
			id: "buttons.settings.plugin-updates",
			component: "settings-page",
			surface: "settings",
			target: PAGE,
			before: (ctx) => inWindowSettings(ctx, "community-plugins"),
			places: {
				"update-all-button-settings-community-plugins": {
					sel: ".vertical-tab-content button",
					text: "Update all",
				},
				"update-button-on-a-plugin-row-settings-community-plugins":
					".vertical-tab-content .mod-list button",
			},
		},
		pluginPage(
			"plugin-disabled",
			async (ctx) => {
				await ctx.js(
					"app.plugins.manifests[arg].version = window.__capVersion; app.plugins.updates = {}; await app.plugins.disablePluginAndSave(arg); await sleep(500);",
					FAKE_ID,
				);
				await browse(ctx, "plugin", "Style Settings");
			},
			{ "enable-button-community-plugins-browser-plugin-page": button("Enable") },
		),
		dialog(
			"uninstall-plugin",
			async (ctx) => {
				await ctx.js("await app.plugins.enablePluginAndSave(arg); await sleep(800);", FAKE_ID);
				await inWindowSettings(ctx, "community-plugins");
				await press(
					ctx,
					".vertical-tab-content .setting-item .clickable-icon[aria-label='More options']",
				);
				await pressItem(ctx, "Uninstall");
			},
			dialogPlaces("uninstall-plugin-dialog", {
				"uninstall-button": "Uninstall",
				"cancel-button": "Cancel",
			}),
		),
		// A theme that is installed and in use: only the app's record says so, its styles are not loaded.
		pluginPage(
			"theme-use",
			async (ctx) => {
				await ctx.js(
					"const c = app.customCss; window.__capTheme ??= [c.theme, { ...c.themes }, c.updates]; c.themes['Minimal'] = { name: 'Minimal', version: '99.0.0', dir: '.obsidian/themes/Minimal', author: 'kepano' }; await sleep(200);",
				);
				await browse(ctx, "theme", "Minimal");
			},
			{
				"use-button-community-themes-browser-theme-page": button("Use"),
				"uninstall-button-community-themes-browser-theme-page": button("Uninstall"),
			},
			{
				synthetic:
					"the app's record of installed themes holds Minimal; its files are not installed",
			},
		),
		pluginPage(
			"theme-active",
			async (ctx) => {
				await ctx.js("app.customCss.theme = 'Minimal'; await sleep(200);");
				await browse(ctx, "theme", "Minimal");
			},
			{
				"stop-using-button-community-themes-browser-theme-page": button("Stop using"),
				"back-icon-community-themes-browser-theme-page": {
					sel: ".setting-page-back-button",
					in: "modal",
				},
			},
			{
				target: { sel: ".modal-content", in: "modal" },
				synthetic: "the app's record says Minimal is in use; its styles are not loaded",
			},
		),
		pluginPage(
			"theme-default",
			async (ctx) => {
				await ctx.js("app.customCss.theme = ''; await sleep(200);");
				await browse(ctx, "theme", "Default");
			},
			{
				"currently-active-button-community-themes-browser-theme-page": {
					sel: ".community-modal-button-container button",
					in: "modal",
				},
			},
			{ synthetic: "the app's record says no theme is in use" },
		),
		pluginPage(
			"theme-check",
			async (ctx) => {
				await ctx.js(
					"const c = app.customCss; c.theme = window.__capTheme[0]; c.themes['Blue Topaz'] = { name: 'Blue Topaz', version: '99.0.0', dir: '.obsidian/themes/Blue Topaz', author: 'pkm-er' }; await sleep(200);",
				);
				await browse(ctx, "theme");
				await ctx.js(OFFLINE);
				await pickListed(ctx, "Blue Topaz");
				await ctx.js(ONLINE);
			},
			{
				"check-for-updates-button-community-themes-browser-theme-page": button("Check for updates"),
			},
			{
				synthetic:
					"the app's record of installed themes holds Blue Topaz; its files are not installed",
				note: "Shown while the theme's own page cannot be loaded (the network goes through a dead proxy for this).",
			},
		),
		pluginPage(
			"theme-update",
			async (ctx) => {
				await ctx.js(
					"const c = app.customCss; c.theme = window.__capTheme[0]; c.themes['Minimal'].version = '1.0.0'; await c.checkForUpdates?.(); await sleep(500);",
				);
				await browse(ctx, "theme", "Minimal");
			},
			{ "update-button-community-themes-browser-theme-page": button("Update") },
			{
				synthetic:
					"the app's record of installed themes holds an old Minimal; its files are not installed",
			},
		),
		{
			id: "buttons.settings.theme-updates",
			component: "settings-page",
			surface: "settings",
			target: PAGE,
			synthetic:
				"the app's record of installed themes holds an old Minimal; its files are not installed",
			before: (ctx) => inWindowSettings(ctx, "appearance"),
			places: {
				"view-updates-button-settings-appearance": {
					sel: ".vertical-tab-content button",
					text: "View updates",
				},
				"update-all-button-settings-appearance": {
					sel: ".vertical-tab-content button",
					text: "Update all",
				},
			},
		},
		pluginPage(
			"theme-install",
			async (ctx) => {
				await ctx.js(
					"const c = app.customCss; [c.theme, c.updates] = [window.__capTheme[0], window.__capTheme[2]]; c.themes = { ...window.__capTheme[1] }; await sleep(200);",
				);
				await browse(ctx, "theme", "Things");
			},
			{ "install-and-use-button-community-themes-browser-theme-page": button("Install and use") },
		),
	],
	teardown: async (ctx) => {
		await ctx.js(ONLINE);
		await ctx.js(
			"app.setting.close(); app.vault.setConfig('settingsPopoutWindow', true); const c = app.customCss; if (window.__capTheme) { c.theme = window.__capTheme[0]; c.themes = { ...window.__capTheme[1] }; c.updates = window.__capTheme[2]; } if (window.__capVersion) app.plugins.manifests[arg].version = window.__capVersion; if (!app.plugins.enabledPlugins.has(arg)) await app.plugins.enablePluginAndSave(arg); await sleep(300);",
			FAKE_ID,
		);
	},
};

const NOTICE = ".notice:has(.notice-cta)";
const notice = (
	id: string,
	before: (ctx: Ctx) => Promise<void>,
	places: Record<string, string>,
	extra: Partial<ItemDef> = {},
): ItemDef => ({
	id: `buttons.notice.${id}`,
	component: "notice",
	surface: "notice",
	target: NOTICE,
	before: async (ctx) => {
		await closeOverlays(ctx);
		await ctx.js(
			"for (const n of document.querySelectorAll('.notice')) n.click(); await sleep(600);",
		);
		await before(ctx);
		await waitFor(ctx, NOTICE, 15000);
	},
	places: Object.fromEntries(
		Object.entries(places).map(([id, text]) => [id, { sel: ".notice-cta", text }]),
	),
	...extra,
});

const notices: Scene = {
	id: "buttons.notices",
	surface: "notice",
	source: "buttons:notices",
	setup: async (ctx) => {
		await baseLayout(ctx);
		await ctx.js(
			`app.vault.setConfig('alwaysUpdateLinks', true); ${makeNote("Buttons/Named.md", "# Named\n")} ${makeNote("Buttons/Names it.md", "Links to [[Named]].\n")} ${makeNote("Buttons/Trash me.md", "Text.\n")} await sleep(1200);`,
		);
	},
	items: [
		notice(
			"trash",
			async (ctx) => {
				// The system trash refuses the file: the app's own call to it answers no (nothing is moved).
				await ctx.js(
					"const a = app.vault.adapter; window.__capTrash ??= a.trashSystem; a.trashSystem = async () => false; app.vault.setConfig('trashOption', 'system'); try { await app.fileManager.trashFile(app.vault.getAbstractFileByPath('Buttons/Trash me.md')); } catch {} a.trashSystem = window.__capTrash; app.vault.setConfig('trashOption', 'local'); await sleep(400);",
				);
			},
			{ "settings-button-on-the-trash-notice-notice": "Settings" },
			{ synthetic: "the system trash call answers that it failed" },
		),
		notice(
			"files-updated",
			async (ctx) => {
				await ctx.js(
					"const t = '---\\ntag: one\\nalias: two\\n---\\n'; const f = app.vault.getAbstractFileByPath('Buttons/Legacy.md'); if (f) await app.vault.modify(f, t); else await app.vault.create('Buttons/Legacy.md', t); await sleep(600); app.commands.executeCommandById('app:migrate-frontmatter'); await sleep(700); cap.last('.modal-container .modal button.mod-cta')?.click(); for (let i = 0; i < 60 && !document.querySelector('.notice-cta'); i++) await sleep(100); [...document.querySelectorAll('.modal button')].find((b) => b.textContent === 'Done')?.click(); await sleep(500);",
				);
			},
			{ "undo-button-on-the-files-updated-notice-notice": "Undo" },
		),
		notice(
			"missing-template",
			async (ctx) => {
				await ctx.js(
					"const p = app.internalPlugins.getPluginById('zk-prefixer').instance; const was = p.options.template; p.options.template = 'Templates/Missing template'; app.commands.executeCommandById('zk-prefixer'); await sleep(1200); p.options.template = was;",
				);
			},
			{ "settings-button-on-the-missing-template-notice-notice": "Settings" },
		),
		notice(
			"plugin-updates",
			async (ctx) => {
				await ctx.js(
					"window.__capVersion ??= app.plugins.manifests[arg].version; app.plugins.manifests[arg].version = '1.0.0'; await app.plugins.checkForUpdates(true); app.plugins.manifests[arg].version = window.__capVersion; app.plugins.updates = {};",
					FAKE_ID,
				);
			},
			{ "view-button-on-the-plugin-updates-notice-notice": "View" },
			{
				note: "The installed plugin claims version 1.0.0, so Obsidian's own update check offers the newer one.",
			},
		),
		notice(
			"secrets",
			async (ctx) => {
				await ctx.js(
					"app.secretStorage.setSecret('sample-secret', 'not a real secret'); await sleep(200); await app.secretStorage.load(); await sleep(400);",
				);
			},
			{
				"learn-more-button-on-the-secrets-notice-notice": "Learn more",
				"don-t-show-again-button-on-the-secrets-notice-notice": "Don't show again",
			},
			{
				note: "Shown at startup when secrets are saved without the system's secret store (the isolated session has none).",
			},
		),
		{
			...notice(
				"image-saved",
				async (ctx) => {
					await board(ctx);
					await ctx.js(
						`const path = ${JSON.stringify(`${WORK}/export-test.png`)}; const d = electron.remote.dialog; window.__capSave ??= d.showSaveDialog; d.showSaveDialog = async () => ({ canceled: false, filePath: path }); app.commands.executeCommandById('canvas:export-as-image'); await sleep(900); [...document.querySelectorAll('.modal button')].find((b) => /^Save/.test(b.textContent))?.click(); await sleep(4000); d.showSaveDialog = window.__capSave;`,
					);
				},
				{
					"show-in-system-explorer-button-on-the-image-saved-notice-notice":
						"Show in system explorer",
				},
			),
		},
	],
	teardown: async (ctx) => {
		await ctx.js(
			"for (const n of document.querySelectorAll('.notice')) n.click(); await sleep(300);",
		);
	},
};

/** Places one at a time that need their own steps in the main window. */
const single: Scene = {
	id: "buttons.single",
	surface: "workspace",
	source: "buttons:single",
	setup: baseLayout,
	items: [
		{
			id: "buttons.migration.stop",
			component: "modal",
			surface: "modal",
			target: { sel: ".modal", in: "modal" },
			before: async (ctx) => {
				await ctx.command("app:migrate-frontmatter");
				await ctx.sleep(700);
				// The conversion waits at its first pause until the shot is taken.
				await ctx.js(
					"const sl = window.sleep; window.__capHold = new Promise((r) => { window.__capRelease = r; }); window.sleep = async (ms) => { window.sleep = sl; await window.__capHold; return sl(ms); }; cap.last('.modal-container .modal button.mod-cta')?.click(); await new Promise((r) => setTimeout(r, 800));",
				);
			},
			places: { "stop-button-frontmatter-migration-dialog": "" },
			note: "Held at its first internal pause, so the running state stays up; released by the next item.",
		},
		{
			id: "buttons.graph.filter-search",
			component: "graph-controls",
			surface: "graph",
			target: ".graph-controls",
			before: async (ctx) => {
				await ctx.js(
					"window.__capRelease?.(); await sleep(1500); for (const n of document.querySelectorAll('.notice')) n.click();",
				);
				await closeOverlays(ctx);
				await ctx.command("graph:open");
				await ctx.sleep(2000);
				await ctx.js(
					"const c = document.querySelector('.graph-controls'); if (c.classList.contains('is-close')) c.querySelector('.graph-controls-button.mod-open')?.click(); await sleep(400); const s = c.querySelector('.mod-filter'); if (s?.classList.contains('is-collapsed')) s.querySelector('.tree-item-self').click(); await sleep(500);",
				);
				await typeIn(ctx, ".graph-controls .mod-search-setting input", "a");
			},
			places: {
				"clear-x-filters-search-field-graph-view-settings-panel":
					".graph-controls .mod-search-setting .search-input-clear-button",
			},
		},
		{
			id: "buttons.graph.local-open",
			component: "graph-controls",
			surface: "graph",
			target: ".workspace-leaf-content[data-type='localgraph'] .graph-controls",
			before: async (ctx) => {
				await ctx.open("Markdown/Links.md", "live");
				await ctx.command("graph:open-local");
				await ctx.sleep(2000);
				await ctx.js(
					"const c = document.querySelector(`[data-type='localgraph'] .graph-controls`); if (!c.classList.contains('is-close')) c.querySelector('.graph-controls-button.mod-close')?.click(); await sleep(600);",
				);
			},
			places: { "open-graph-settings-icon-local-graph-settings-panel": "" },
		},
		{
			id: "buttons.pdf.outline",
			component: "pdf-sidebar",
			surface: "pdf",
			target: leaf(".pdf-sidebar-container, .pdf-outline-view"),
			before: async (ctx) => {
				await ctx.js(
					"for (const l of app.workspace.getLeavesOfType('localgraph')) l.detach(); for (const l of app.workspace.getLeavesOfType('graph')) l.detach();",
				);
				await ctx.js(
					"const v = app.vault; if (!v.getAbstractFileByPath('Buttons')) await v.createFolder('Buttons'); let f = v.getAbstractFileByPath('Buttons/outline.pdf'); if (!f) f = await v.createBinary('Buttons/outline.pdf', new TextEncoder().encode(arg).buffer); await app.workspace.getLeaf(false).openFile(f); await sleep(2500);",
					outlinePdf(),
				);
				await press(ctx, ".workspace-leaf.mod-active [aria-label='Toggle sidebar']");
				await press(ctx, ".workspace-leaf.mod-active [aria-label='Sidebar options']");
				await pressItem(ctx, "Table of contents");
				await waitFor(ctx, ".pdf-outline-view .tree-item-icon");
			},
			places: { "fold-arrow-on-every-outline-entry-pdf-outline-sidebar": "" },
		},
		...(
			[
				["middle", "", {}],
				["paused", "b", {}],
			] as const
		).map(
			([name, key]): ItemDef => ({
				id: `buttons.slides.${name}`,
				component: "slides",
				surface: "slides",
				target: ".slides-container",
				full: true,
				before: async (ctx) => {
					await ctx.js(
						makeNote(
							"Buttons/Slides.md",
							"# First\n\nText\n\n---\n\n# Second\n\nText\n\n---\n\n# Third\n\nText\n",
						),
					);
					if (!(await ctx.js<boolean>("return !!document.querySelector('.slides-container');"))) {
						await ctx.open("Buttons/Slides.md", "live");
						await ctx.command("slides:start");
						await ctx.sleep(1500);
						await ctx.js("document.activeElement?.blur?.();");
						await press(ctx, ".slides-container .navigate-right");
						await ctx.sleep(1200);
					}
					if (key) {
						await ctx.page.keyboard.press(key);
						await ctx.sleep(1200);
					}
				},
				places:
					name === "paused"
						? { "resume-presentation-button-slides-presentation": "" }
						: {
								"left-arrow-slides-presentation": "",
								"right-arrow-slides-presentation": "",
							},
			}),
		),
		{
			id: "buttons.bases.summary-search",
			component: "menu",
			surface: "bases",
			target: ".menu",
			before: async (ctx) => {
				await ctx.js("document.querySelector('.slides-close-btn')?.click(); await sleep(600);");
				await openBase("Table view")(ctx);
				await ctx.js(
					"const e = [...document.querySelectorAll('.bases-table-footer .bases-table-summary-value, .bases-table-footer .bases-td, .bases-table-footer > *')].find((x) => x.getClientRects().length); e?.scrollIntoView({ block: 'nearest' }); await sleep(200);",
				);
				await press(
					ctx,
					".bases-table-footer .bases-table-footer-cell, .bases-tfoot .bases-td, .bases-table-footer .bases-td",
				);
				await typeIn(ctx, ".menu .search-input-container input", "a");
			},
			places: { "clear-x-search-field-summary-popup-of-a-base-column": "" },
		},
		{
			id: "buttons.bases.option-group",
			component: "menu",
			surface: "bases",
			target: ".menu",
			before: async (ctx) => {
				await closeOverlays(ctx);
				// A view type with grouped options, from a throwaway plugin through Obsidian's own API.
				await ctx.js(
					"const a = app.vault.adapter; const dir = '.obsidian/plugins/capture-view'; if (!(await a.exists(dir))) await a.mkdir(dir); await a.write(dir + '/manifest.json', JSON.stringify({ id: 'capture-view', name: 'Sample view', version: '1.0.0', minAppVersion: '1.0.0', description: '', author: '' })); await a.write(dir + '/main.js', arg); await app.plugins.loadManifests(); await app.plugins.enablePlugin('capture-view'); await sleep(400);",
					"const o = require('obsidian'); module.exports = class extends o.Plugin { onload() { this.registerBasesView('capture-view', { name: 'Sample view', icon: 'lucide-map', factory: (c) => new (class extends o.BasesView { type = 'capture-view'; onDataUpdated() {} })(c), options: () => [{ type: 'group', displayName: 'Display', items: [{ type: 'text', key: 'a', displayName: 'Title' }] }] }); } };",
				);
				await ctx.js(
					`${makeNote("Buttons/Grouped options.base", "views:\n  - type: capture-view\n    name: Sample\n")} await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath('Buttons/Grouped options.base')); await sleep(1500);`,
				);
				await click(ctx, leaf(".bases-toolbar-views-menu"));
				await ctx.sleep(600);
				await press(
					ctx,
					".menu .bases-toolbar-menu-item-icon.clickable-icon, .menu .clickable-icon:not(.search-input-clear-button)",
				);
				await ctx.sleep(700);
			},
			places: {
				"fold-arrow-on-every-option-group-views-popup-of-a-base-configure-view-page": "",
			},
			note: "The view type is a throwaway sample registered through Obsidian's plugin API.",
		},
		{
			id: "buttons.kanban.new",
			component: "bases-view",
			surface: "bases",
			target: leaf(".bases-kanban-column:not([style*='opacity: 0'])"),
			before: async (ctx) => {
				await openBase("Board")(ctx);
				await ctx.sleep(600);
			},
			places: {
				"new-button-under-a-column-base-kanban-view": leaf(
					".bases-kanban-column:not([style*='opacity: 0']) .bases-kanban-column-footer .text-icon-button",
				),
			},
		},
		...(
			[
				["image", "![[sample-image.png]]", ".internal-embed.image-embed"],
				["fold-live", "", ""],
			] as const
		)
			.slice(0, 1)
			.map(
				([name, text, sel]): ItemDef => ({
					id: `buttons.embed-actions.${name}`,
					component: "embed",
					surface: "editor-live-preview",
					pointer: true,
					pseudo: ["hover"],
					state: "hover",
					target: leaf(sel),
					before: async (ctx) => {
						await closeOverlays(ctx);
						await ctx.js(makeNote("Buttons/Embed.md", `# Embed\n\n${text}\n`));
						await ctx.open("Buttons/Embed.md", "live");
						await ctx.sleep(900);
						await hover(ctx, `.workspace-leaf.mod-active ${sel}`);
					},
					places: {
						"edit-this-block-icon-on-an-embedded-image-audio-or-video-note-live-preview": "",
						"zoom-in-icon-on-every-embedded-image-note-live-preview": "",
					},
				}),
			),
		...(["live", "reading"] as const).map(
			(mode): ItemDef => ({
				id: `buttons.list-fold.${mode}`,
				component: "list",
				surface: mode === "live" ? "editor-live-preview" : "editor-reading-view",
				pointer: true,
				pseudo: ["hover"],
				state: "hover",
				target: leaf(
					mode === "live"
						? ".internal-embed .markdown-rendered ul > li"
						: ".markdown-reading-view ul > li",
				),
				before: async (ctx) => {
					await ctx.js(
						`${makeNote("Buttons/List.md", "- Parent item\n  - Child item\n  - Second child\n- Next item\n")} ${makeNote("Buttons/List embed.md", "# Embed\n\n![[List]]\n")}`,
					);
					await ctx.open(mode === "live" ? "Buttons/List embed.md" : "Buttons/List.md", mode);
					await ctx.sleep(1000);
					const at = await ctx.js<[number, number]>(
						"const e = [...document.querySelectorAll('.workspace-leaf.mod-active ' + arg)].find((x) => x.getClientRects().length); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2];",
						`${mode === "live" ? ".internal-embed" : ".markdown-reading-view"} ul > li .list-collapse-indicator svg`,
					);
					await ctx.page.mouse.move(at[0] + 5, at[1]);
					await ctx.page.mouse.move(at[0], at[1], { steps: 4 });
					await ctx.sleep(600);
				},
				places: {
					[mode === "live"
						? "fold-arrow-on-every-list-item-note-embedded-in-a-note-live-preview"
						: "fold-arrow-on-every-list-item-note-reading-view"]: "",
				},
			}),
		),
		dialog(
			"publish-logged-out",
			async (ctx) => {
				await ctx.command("publish:view-changes");
				await ctx.sleep(1500);
			},
			{
				"close-x-publish-dialog": { sel: ".modal-header-button", in: "modal" },
			},
		),
		...(
			[
				[
					"install",
					"9.9.9",
					"install-obsidian-dialog",
					{ "install-button": "Install", "cancel-button": "Cancel" },
				],
				["too-old", "0.1.0", "unable-to-install-obsidian-dialog", { "okay-button": "Okay" }],
			] as const
		).map(([name, version, where, buttons]) =>
			dialog(
				`asar-${name}`,
				async (ctx) => {
					const path = `${WORK}/asar-drop/obsidian-${version}.asar`;
					await board(ctx);
					await ctx.js(
						"const fs = require('fs'); fs.mkdirSync(require('path').dirname(arg), { recursive: true }); fs.writeFileSync(arg, 'not a real app file');",
						path,
					);
					const cdp = await ctx.page.context().newCDPSession(ctx.page);
					const data = { items: [], files: [path], dragOperationsMask: 1 };
					for (const type of ["dragEnter", "dragOver", "dragOver", "drop"] as const) {
						await cdp.send("Input.dispatchDragEvent", { type, x: 700, y: 500, data });
						await ctx.sleep(200);
					}
					await cdp.detach();
					await ctx.sleep(800);
					await ctx.js("require('fs').unlinkSync(arg);", path);
				},
				dialogPlaces(where, buttons as Record<string, string>),
				{ note: "An empty file with that name is dropped on the window; nothing is installed." },
			),
		),
		dialog(
			"trust",
			async (ctx) => {
				// What Obsidian does for a vault with plugins it has not been asked about yet.
				await ctx.js(
					"const p = app.plugins; window.__capEnable ??= p.isEnabled; const key = 'enable-plugin-' + app.appId; const was = localStorage.getItem(key); localStorage.removeItem(key); p.isEnabled = () => false; const g = app.customCss.globallyDisable; app.customCss.globallyDisable = async () => {}; try { await p.initialize(); } finally { p.isEnabled = window.__capEnable; app.customCss.globallyDisable = g; if (was !== null) localStorage.setItem(key, was); } await sleep(400);",
				);
			},
			{
				...dialogPlaces("do-you-trust-the-author-dialog", {
					"browse-vault-in-restricted-mode-button": "Browse vault in Restricted Mode",
					"trust-author-and-enable-plugins-button": "Trust author and enable plugins",
				}),
			},
			{ synthetic: "the app's own startup check runs again as in a vault it has not asked about" },
		),
	],
	teardown: async (ctx) => {
		await ctx.js(
			"window.__capRelease?.(); document.querySelector('.slides-close-btn')?.click(); for (const t of ['graph', 'localgraph']) for (const l of app.workspace.getLeavesOfType(t)) l.detach(); await sleep(300);",
		);
	},
};

/** The canvas export's progress, in the small window Obsidian opens for it. */
const popoutTab: Scene = {
	id: "buttons.popout-tab",
	surface: "window",
	source: "buttons:popout",
	window: "popout",
	opener: async (main) => {
		await main.open("Markdown/Links.md", "live");
		await main.js(
			"const l = app.workspace.openPopoutLeaf({ size: { width: 1000, height: 700 } }); await l.openFile(app.vault.getAbstractFileByPath('Markdown/Headings.md')); await sleep(1200);",
		);
	},
	setup: async (ctx) => {
		await ctx.sleep(800);
	},
	items: [
		{
			id: "buttons.popout-tab.window",
			component: "workspace",
			surface: "window",
			target: "body",
			full: true,
			auto: "-pop-out-window-tab-bar$",
		},
	],
};

const exportProgress: Scene = {
	id: "buttons.canvas-export",
	surface: "window",
	source: "buttons:canvas-export",
	window: "popout",
	opener: async (main) => {
		await board(main);
		await main.js(
			`const path = ${JSON.stringify(`${WORK}/export-test.png`)}; const d = electron.remote.dialog; window.__capSave ??= d.showSaveDialog; d.showSaveDialog = async () => ({ canceled: false, filePath: path }); app.commands.executeCommandById('canvas:export-as-image'); await sleep(900); const sl = window.sleep; window.__capHold = new Promise((r) => { window.__capRelease = r; }); window.sleep = async (ms) => { window.sleep = sl; await window.__capHold; return sl(ms); }; [...document.querySelectorAll('.modal button')].find((b) => /^Save/.test(b.textContent))?.click(); await new Promise((r) => setTimeout(r, 1200));`,
		);
	},
	setup: async (ctx) => {
		await ctx.sleep(500);
	},
	items: [
		{
			id: "buttons.canvas.export-stop",
			component: "progress-bar",
			surface: "window",
			target: ".progress-bar-container",
			places: { "stop-button-export-as-image-progress": "" },
			note: "The export is held at its first internal pause, so its progress window stays up.",
		},
	],
	teardown: async (ctx) => {
		await ctx.js(
			"[...document.querySelectorAll('.progress-bar button')].forEach((b) => b.click()); window.__capRelease?.(); await sleep(5000); if (window.__capSave) electron.remote.dialog.showSaveDialog = window.__capSave; for (const n of document.querySelectorAll('.notice')) n.click();",
		);
	},
};

// Notes whose blocks show each of the editor's and the reading view's own buttons, a few per note so
// that they fit a small popup.
const PARTS: Record<string, string> = {
	text: "## A heading\n\nText under it.\n\n- Parent item\n  - Child item\n- Next item\n",
	callout: "Text before.\n\n> [!note]+ A callout\n> Text in it.\n\nText after.\n",
	code: "Text before.\n\n```js\nfunction wind() {\n\treturn 1;\n}\n```\n\nText after.\n",
	html: "Text before.\n\n<div>An HTML block</div>\n\nText after.\n",
	highlight: "A ==\ud83d\udd34red== word.\n",
	table: "Text before.\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\nText after.\n",
	math: "Text before.\n\n$$x^2$$\n\nText after.\n",
	mermaid: "Text before.\n\n```query\npalmtree\n```\n\nText after.\n",
	image: "Text before.\n\n![[sample-image.png|120]]\n\nText after.\n",
	base: "Text before.\n\n![[V list.base]]\n\nText after.\n",
	pdf: "Text before.\n\n![[find.pdf]]\n\nText after.\n",
	props:
		'---\ntags:\n  - one\n  - two\nday: 2026-11-22\nlink: "[[Headings]]"\nmismatch: some text\n---\nText.\n',
	broken: "---\nkey: [unclosed\n---\nText.\n",
	calloutcode:
		"Text before.\n\n> [!note]+ A callout\n> ```js\n> const wind = 1;\n> ```\n\nText after.\n",
};
const DATA_NOTES = [1, 2, 3]
	.map((n) =>
		makeNote(
			`Buttons/Data/Item ${n}.md`,
			`---\nday: 2026-11-2${n}\nlink: "[[Headings]]"\nwords:\n  - one\n  - two\nkind: ${n === 3 ? "B" : "A"}\n---\n`,
		),
	)
	.join(" ");
const VIEWS: Record<string, string> = {
	table:
		"type: table\n    name: Table\n    order: [file.name, day, link, words, formula.broken]\n    summaries:\n      file.name: Filled",
	grouped:
		"type: table\n    name: Grouped\n    groupBy:\n      property: kind\n      direction: ASC\n    order: [file.name, day]\n    summaries:\n      file.name: Filled",
	cards: "type: cards\n    name: Cards\n    order: [file.name, formula.broken]",
	list: "type: list\n    name: List\n    order: [file.name, formula.broken]",
	kanban:
		"type: kanban\n    name: Board\n    groupBy:\n      property: kind\n      direction: ASC\n    order: [file.name, formula.broken]",
	empty: "type: kanban\n    name: Empty\n    order: [file.name]",
};
const VIEW_SLUGS: Record<string, string> = {
	table: "(table|toolbar)",
	grouped: "(grouped-view|table)",
	cards: "cards-view",
	list: "list-view",
	kanban: "kanban-view",
	empty: "empty-kanban-view",
};
const baseText = (view: string): string =>
	`filters:\n  and:\n    - file.inFolder("Buttons/Data")\nformulas:\n  broken: file.name.notAFunction()\nviews:\n  - ${VIEWS[view]}\n`;
/**
 * The places one part can show: an embedded PDF has its own toolbar buttons that looser selectors
 * also match, and the fold arrow on the properties block is only in the note with broken properties.
 */
const partAuto = (part: string, where: string): string =>
	part === "pdf"
		? `^(edit-this-block-icon-on-an-embedded-pdf|open-link-icon).*${where}`
		: part === "broken"
			? where
			: `^(?!fold-arrow-on-the-properties-block).*${where}`;
/** All the notes, bases and canvases the context scenes use. */
async function contextNotes(ctx: Ctx): Promise<void> {
	await ctx.js(
		"const v = app.vault; for (const f of ['Buttons', 'Buttons/Data']) if (!v.getAbstractFileByPath(f)) await v.createFolder(f);",
	);
	await ctx.js(
		"if (!app.vault.getAbstractFileByPath('Buttons/find.pdf')) await app.vault.createBinary('Buttons/find.pdf', new TextEncoder().encode(arg).buffer);",
		findPdf(),
	);
	await ctx.js(
		[
			DATA_NOTES,
			...Object.keys(VIEWS).map((v) => makeNote(`Buttons/V ${v}.base`, baseText(v))),
			...Object.entries(PARTS).map(([k, text]) => makeNote(`Buttons/P ${k}.md`, text)),
			...Object.keys(PARTS).map((k) =>
				makeNote(`Buttons/L ${k}.md`, `Hover over [[P ${k}]] here.\n`),
			),
			...Object.keys(PARTS).map((k) => makeNote(`Buttons/E ${k}.md`, `![[P ${k}]]\n`)),
			...Object.keys(VIEWS).flatMap((v) => [
				makeNote(`Buttons/EV ${v}.md`, `![[V ${v}.base]]\n`),
				makeNote(
					`Buttons/CV ${v}.md`,
					`Text before.\n\n\`\`\`base\n${baseText(v)}\`\`\`\n\nText after.\n`,
				),
				makeNote(`Buttons/LV ${v}.md`, `Hover over [[V ${v}.base]] here.\n`),
			]),
			makeNote("Buttons/L pdf file.md", "Hover over [[find.pdf]] here.\n"),
			"await sleep(1500);",
		].join(" "),
	);
}
/** The page preview of the note's link, opened with Ctrl and the pointer, the pointer then in it. */
async function pagePreview(ctx: Ctx, note: string): Promise<void> {
	await closeOverlays(ctx);
	await ctx.page.mouse.move(700, 1);
	await ctx.open(note, "reading");
	await ctx.sleep(500);
	await ctx.page.keyboard.down("Control");
	try {
		await hover(ctx, ".workspace-leaf.mod-active .markdown-reading-view a.internal-link");
		await waitFor(ctx, ".popover.hover-popover", 5000);
		await ctx.sleep(1200);
	} finally {
		await ctx.page.keyboard.up("Control");
	}
	const [x, y, w, h] = await boxOf(ctx, ".popover.hover-popover");
	await ctx.page.mouse.move(x + w - 24, y + h - 12, { steps: 6 });
	await ctx.sleep(400);
}
const POPOVER: Target = ".popover.hover-popover";

const contexts: Scene = {
	id: "buttons.contexts",
	surface: "workspace",
	source: "buttons:contexts",
	setup: async (ctx) => {
		await baseLayout(ctx);
		await contextNotes(ctx);
	},
	items: [
		// Bases: in their own tab, embedded, as a code block, in a page preview.
		...Object.entries(VIEW_SLUGS).flatMap(([view, slug]): ItemDef[] => [
			{
				id: `buttons.ctx.base-tab.${view}`,
				component: "bases-view",
				surface: "bases",
				target: leaf(".view-content"),
				before: async (ctx) => {
					await closeOverlays(ctx);
					await ctx.js(
						"await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath(arg)); await sleep(1500);",
						`Buttons/V ${view}.base`,
					);
				},
				auto: `-base-${slug}$`,
			},
			...(
				[
					["embed-live", "EV", "live", "base-embedded-in-a-note-live-preview"],
					["embed-reading", "EV", "reading", "base-embedded-in-a-note-reading-view"],
					["block-live", "CV", "live", "base-code-block-in-a-note-live-preview"],
					["block-reading", "CV", "reading", "base-code-block-in-a-note-reading-view"],
				] as const
			).map(
				([name, prefix, mode, where]): ItemDef => ({
					id: `buttons.ctx.base-${name}.${view}`,
					component: "bases-view",
					surface: mode === "live" ? "editor-live-preview" : "editor-reading-view",
					target: leaf(".view-content"),
					before: async (ctx) => {
						await closeOverlays(ctx);
						await ctx.open(`Buttons/${prefix} ${view}.md`, mode);
						await waitFor(ctx, ".workspace-leaf.mod-active .bases-toolbar", 8000);
						await ctx.js("document.activeElement?.blur?.(); await sleep(900);");
					},
					auto: `-${where}-${slug}$`,
				}),
			),
			{
				id: `buttons.ctx.base-preview.${view}`,
				component: "popover",
				surface: "popover",
				target: POPOVER,
				before: (ctx) => pagePreview(ctx, `Buttons/LV ${view}.md`),
				auto: `-base-in-a-page-preview-${slug}$`,
			},
		]),
		{
			id: "buttons.ctx.base-preview.search",
			component: "popover",
			surface: "popover",
			target: POPOVER,
			before: async (ctx) => {
				await pagePreview(ctx, "Buttons/LV table.md");
				await press(ctx, ".popover .bases-toolbar-search");
				await typeIn(ctx, ".popover .bases-search-row input");
			},
			auto: "-base-in-a-page-preview-search-row$",
		},
		// Notes in a page preview, read and edited.
		...Object.keys(PARTS).flatMap((part): ItemDef[] => [
			{
				id: `buttons.ctx.preview.${part}`,
				component: "popover",
				surface: "popover",
				target: POPOVER,
				before: (ctx) => pagePreview(ctx, `Buttons/L ${part}.md`),
				auto: partAuto(part, "(?<!settings)-page-preview$"),
			},
			{
				id: `buttons.ctx.preview-edit.${part}`,
				component: "popover",
				surface: "popover",
				target: POPOVER,
				before: async (ctx) => {
					await pagePreview(ctx, `Buttons/L ${part}.md`);
					await ctx.js(
						"const p = [...document.querySelectorAll('.popover.hover-popover')].find((e) => e.getClientRects().length); const v = p.querySelector('.markdown-preview-view'); const b = v.getBoundingClientRect(); window.__capAt = [b.x + b.width / 2, b.bottom - 14];",
					);
					const at = await ctx.js<[number, number]>("return window.__capAt;");
					await ctx.page.mouse.click(at[0], at[1]);
					await ctx.sleep(900);
					if (part === "highlight")
						await ctx.js(
							"const e = app.workspace.activeEditor?.editor; e?.focus(); e?.setCursor({ line: 0, ch: 7 }); await sleep(600);",
						);
					await ctx.page.mouse.move(at[0], at[1] + 4);
				},
				auto: partAuto(part, "-page-preview-editing$"),
			},
			...(["live", "reading"] as const).map(
				(mode): ItemDef => ({
					id: `buttons.ctx.note-${mode}.${part}`,
					component: "markdown-view",
					surface: mode === "live" ? "editor-live-preview" : "editor-reading-view",
					target: leaf(".view-content"),
					before: async (ctx) => {
						await closeOverlays(ctx);
						await ctx.open(`Buttons/P ${part}.md`, mode);
						if (part === "highlight" && mode === "live") await inHighlight(ctx);
						else await ctx.js("document.activeElement?.blur?.(); await sleep(1000);");
					},
					auto: partAuto(
						part,
						`(?<!embedded-in-a)-note-${mode === "live" ? "live-preview" : "reading-view"}(-properties)?$`,
					),
				}),
			),
			...(["live", "reading"] as const).map(
				(mode): ItemDef => ({
					id: `buttons.ctx.embed-${mode}.${part}`,
					component: "embed",
					surface: mode === "live" ? "editor-live-preview" : "editor-reading-view",
					target: leaf(".view-content"),
					before: async (ctx) => {
						await closeOverlays(ctx);
						await ctx.open(`Buttons/E ${part}.md`, mode);
						await ctx.js("document.activeElement?.blur?.(); await sleep(1200);");
					},
					auto: partAuto(
						part,
						`-note-embedded-in-a-note-${mode === "live" ? "live-preview" : "reading-view"}$`,
					),
				}),
			),
		]),
		{
			id: "buttons.ctx.callout-code",
			component: "callout",
			surface: "editor-live-preview",
			target: leaf(".view-content"),
			before: async (ctx) => {
				await closeOverlays(ctx);
				await ctx.open("Buttons/P calloutcode.md", "live");
				await ctx.js("document.activeElement?.blur?.(); await sleep(900);");
			},
			auto: "^copy-code-button-in-a-callout-note-live-preview$",
		},
	],
	teardown: async (ctx) => {
		await ctx.page.mouse.move(700, 1);
	},
};

/** Puts the caret inside the text's highlight in whichever editor has the focus. */
const inHighlight = (ctx: Ctx) =>
	ctx.js(
		"const e = app.workspace.activeEditor?.editor; e?.focus(); const n = e.getValue().split('\\n').findIndex((l) => l.includes('==')); e?.setCursor({ line: n, ch: e.getLine(n).indexOf('==') + 5 }); await sleep(600);",
	);

/** A canvas with one card, fitted to the window and zoomed in. */
async function card(ctx: Ctx, file: string, width = 460, height = 420): Promise<void> {
	await closeOverlays(ctx);
	const json = JSON.stringify({
		nodes: [{ id: "c", type: "file", file, x: 0, y: 0, width, height }],
		edges: [],
	});
	await ctx.js(
		`${makeNote("Buttons/Card.canvas", json)} const f = app.vault.getAbstractFileByPath('Buttons/Card.canvas'); await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath('Markdown/Links.md')); await sleep(300); await app.workspace.getLeaf(false).openFile(f); await sleep(1200); const c = app.workspace.activeLeaf.view.canvas; c.selectOnly(c.nodes.get('c')); c.zoomToSelection(); await sleep(1800); document.activeElement?.blur?.(); c.deselectAll(); await sleep(400);`,
	);
}
const CARD: Target = ".canvas-node";

const cards: Scene = {
	id: "buttons.cards",
	surface: "canvas",
	source: "buttons:canvas-cards",
	setup: async (ctx) => {
		await baseLayout(ctx);
		await contextNotes(ctx);
	},
	items: [
		...Object.entries(VIEW_SLUGS).map(
			([view, slug]): ItemDef => ({
				id: `buttons.card.base.${view}`,
				component: "canvas-node",
				target: CARD,
				before: async (ctx) => {
					await card(ctx, `Buttons/V ${view}.base`, 760, 460);
					await waitFor(ctx, ".canvas-node .bases-toolbar", 8000);
				},
				auto: `-base-card-on-a-canvas-${slug}$`,
			}),
		),
		{
			id: "buttons.card.base.search",
			component: "canvas-node",
			target: CARD,
			before: async (ctx) => {
				await card(ctx, "Buttons/V table.base", 760, 460);
				await ctx.js(
					"const c = app.workspace.activeLeaf.view.canvas; const n = c.nodes.get('c'); c.selectOnly(n); n.startEditing?.(); await sleep(700);",
				);
				await press(ctx, ".canvas-node .bases-toolbar-search");
				await typeIn(ctx, ".canvas-node .bases-search-row input");
			},
			auto: "-base-card-on-a-canvas-search-row$",
		},
		{
			id: "buttons.card.pdf",
			component: "canvas-node",
			target: CARD,
			before: async (ctx) => {
				await card(ctx, "Buttons/find.pdf", 600, 480);
				await waitFor(ctx, ".canvas-node .pdf-toolbar", 10000);
			},
			auto: "-pdf-in-a-canvas-card-toolbar$",
		},
		{
			id: "buttons.card.pdf-find",
			component: "canvas-node",
			target: CARD,
			before: async (ctx) => {
				await card(ctx, "Buttons/find.pdf", 600, 480);
				await ctx.js(
					"const c = app.workspace.activeLeaf.view.canvas; const n = c.nodes.get('c'); c.selectOnly(n); n.startEditing?.(); await sleep(900);",
				);
				await waitFor(ctx, ".canvas-node .annotationLayer a", 10000);
				await press(ctx, ".canvas-node .annotationLayer a");
				await typeIn(
					ctx,
					".canvas-node .pdf-findbar input[type='search'], .canvas-node .pdf-findbar .search-input-container input",
					"find",
				);
			},
			auto: "-pdf-in-a-canvas-card-find-bar$",
			note: "Ctrl+F does not reach the card's find bar; it opens from a link in the PDF with the standard Find action.",
		},
		...Object.keys(PARTS).flatMap((part): ItemDef[] => [
			{
				id: `buttons.card.note.${part}`,
				component: "canvas-node",
				target: CARD,
				before: (ctx) => card(ctx, `Buttons/P ${part}.md`),
				auto: partAuto(part, "-note-card-on-a-canvas$"),
			},
			{
				id: `buttons.card.note-edit.${part}`,
				component: "canvas-node",
				target: CARD,
				before: async (ctx) => {
					await card(ctx, `Buttons/P ${part}.md`);
					const [x, y, w, h] = await boxOf(ctx, ".canvas-node");
					await ctx.page.mouse.click(x + w / 2, y + h - 40);
					await ctx.sleep(400);
					await press(ctx, ".canvas-menu .clickable-icon[aria-label^='Edit']");
					await ctx.sleep(1200);
					if (part === "highlight") await inHighlight(ctx);
					if (part === "image") {
						// A selected image keeps its buttons.
						const at = await ctx.js<[number, number]>(
							"const f = document.querySelector('.canvas-node iframe'); const r = f.getBoundingClientRect(), k = r.width / f.clientWidth, i = f.contentDocument.querySelector('.image-embed img').getBoundingClientRect(); return [r.x + (i.x + i.width / 2) * k, r.y + (i.y + i.height / 2) * k];",
						);
						await ctx.page.mouse.click(at[0], at[1]);
						await ctx.sleep(700);
					}
					await ctx.page.mouse.move(x + w / 2, y + h - 30);
				},
				auto: partAuto(part, "-note-card-on-a-canvas-editing$"),
			},
		]),
	],
};

/** The note popover of a base's New button, holding each part's text. */
const newNote: Scene = {
	id: "buttons.new-note",
	surface: "bases",
	source: "buttons:bases-new-note",
	setup: async (ctx) => {
		await baseLayout(ctx);
		await contextNotes(ctx);
	},
	items: Object.entries(PARTS).map(
		([part, text]): ItemDef => ({
			id: `buttons.new-note.${part}`,
			component: "popover",
			surface: "popover",
			target: ".bases-new-item-popover",
			before: async (ctx) => {
				await closeOverlays(ctx);
				// The popover of the item before closes on a click outside it.
				await ctx.page.mouse.click(500, 700);
				await ctx.sleep(600);
				await ctx.js(
					"for (const f of app.vault.getFiles()) if (/Untitled[^/]*\\.md$/.test(f.path)) await app.vault.delete(f); await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath('Buttons/V cards.base')); await sleep(1500);",
				);
				if (!(await ctx.js<boolean>("return !!document.querySelector('.bases-new-item-popover');")))
					await click(ctx, leaf(".bases-toolbar-new-item-menu"));
				if (!(await ctx.js<boolean>("return !!document.querySelector('.bases-new-item-popover');")))
					await click(ctx, leaf(".bases-toolbar-new-item-menu"));
				await waitFor(ctx, ".bases-new-item-popover");
				await ctx.js(
					"const f = app.vault.getFiles().find((x) => /Untitled[^/]*\\.md$/.test(x.path)); await app.vault.modify(f, arg); await sleep(1800);",
					text,
				);
				if (part === "highlight") await inHighlight(ctx);
				if (part === "props") {
					const open = await ctx.js<boolean>(
						`${SHOWN} return !!shown('.bases-new-item-popover .metadata-property');`,
					);
					if (!open) await press(ctx, ".bases-new-item-popover .metadata-properties-heading");
				}
				await ctx.sleep(500);
			},
			auto: partAuto(part, "-new-note-popover-of-a-base$"),
		}),
	),
	teardown: async (ctx) => {
		await ctx.js(
			"for (const f of app.vault.getFiles()) if (/Untitled[^/]*\\.md$/.test(f.path)) await app.vault.delete(f); await sleep(300);",
		);
	},
};

// The pane cuts off the arrow of an outermost list item, so this one has a level more.
const FOOT_DEEP = "- Parent item\n  - Child item\n    - Item under it\n- Next item\n";
const FOOT_PARTS = [
	"text",
	"callout",
	"code",
	"html",
	"highlight",
	"math",
	"mermaid",
	"image",
	"base",
	"pdf",
	"calloutcode",
	"deep",
];
const footNote = (part: string): string =>
	`A note with a footnote.[^1]\n\n[^1]: Footnote text.\n\n${(PARTS[part] ?? FOOT_DEEP)
		.split("\n")
		.map((l) => (l ? `    ${l}` : l))
		.join("\n")}`;
const footnotes: Scene = {
	id: "buttons.footnotes",
	surface: "right-sidebar",
	source: "buttons:footnotes",
	setup: async (ctx) => {
		await baseLayout(ctx);
		await contextNotes(ctx);
		await ctx.js(
			`${FOOT_PARTS.map((k) => makeNote(`Buttons/F ${k}.md`, footNote(k))).join(" ")} app.workspace.rightSplit.setSize?.(460); await sleep(800);`,
		);
	},
	items: FOOT_PARTS.flatMap((part): ItemDef[] => [
		{
			id: `buttons.footnotes.${part}`,
			component: "footnotes",
			surface: "right-sidebar",
			target: pane("footnotes"),
			before: async (ctx) => {
				await ctx.js("for (const l of app.workspace.getLeavesOfType('footnotes')) l.detach();");
				await showPane(ctx, "footnotes", `Buttons/F ${part}.md`);
				await ctx.sleep(900);
			},
			auto: partAuto(part, "-footnotes-pane$"),
			...(part === "deep"
				? {
						places: {
							"fold-arrow-on-every-list-item-footnotes-pane": {
								sel: ".footnote-content .list-collapse-indicator",
								nth: 1,
							},
						},
					}
				: {}),
		},
		{
			id: `buttons.footnotes.edit-${part}`,
			component: "footnotes",
			surface: "right-sidebar",
			target: pane("footnotes"),
			before: async (ctx) => {
				await ctx.js("for (const l of app.workspace.getLeavesOfType('footnotes')) l.detach();");
				await showPane(ctx, "footnotes", `Buttons/F ${part}.md`);
				await ctx.sleep(600);
				await press(
					ctx,
					`${pane("footnotes")} .footnote-content p, ${pane("footnotes")} .footnote-content`,
				);
				await ctx.sleep(900);
				// Editing starts with the caret in the blocks: they only render without it.
				if (part === "highlight") await inHighlight(ctx);
				else
					await ctx.js(
						"app.workspace.activeEditor?.editor?.setCursor({ line: 0, ch: 0 }); await sleep(900);",
					);
			},
			auto: partAuto(part, "-footnotes-pane-editing$"),
			...(part === "deep"
				? {
						places: {
							"fold-arrow-on-every-list-item-footnotes-pane-editing": {
								sel: ".footnote-content .HyperMD-list-line .collapse-indicator",
								nth: 1,
							},
						},
					}
				: {}),
		},
	]),
	teardown: async (ctx) => {
		await ctx.js(
			"app.workspace.rightSplit.setSize?.(300); for (const l of app.workspace.getLeavesOfType('footnotes')) l.detach();",
		);
	},
};

/** A throwaway plugin with a page that uses Obsidian's own secret setting. */
const SECRET_PLUGIN = {
	"manifest.json": JSON.stringify({
		id: "capture-secret",
		name: "Sample plugin",
		version: "1.0.0",
		minAppVersion: "1.0.0",
		description: "A sample page with a secret setting.",
		author: "Sample",
	}),
	"main.js":
		"const o = require('obsidian'); module.exports = class extends o.Plugin { async onload() { this.secrets = { key: 'sample-secret', other: 'missing-secret', none: '' }; const p = this; this.addSettingTab(new (class extends o.PluginSettingTab { display() { this.containerEl.empty(); for (const [k, v] of Object.entries(p.secrets)) new o.Setting(this.containerEl).setName('API key ' + k).addComponent((el) => new o.SecretComponent(this.app, el).setValue(v)); } })(this.app, this)); } };",
};
const secrets: Scene = {
	id: "buttons.secrets",
	surface: "settings",
	source: "buttons:secret-settings",
	window: "popout",
	opener: async (main) => {
		await main.js(
			"const a = app.vault.adapter; const dir = '.obsidian/plugins/capture-secret'; if (!(await a.exists(dir))) await a.mkdir(dir); for (const [n, t] of Object.entries(arg)) await a.write(dir + '/' + n, t); app.secretStorage.setSecret('sample-secret', 'not a real secret'); app.secretStorage.setSecret('second-secret', 'not a real secret'); await app.plugins.loadManifests(); await app.plugins.enablePlugin('capture-secret'); await sleep(500);",
			SECRET_PLUGIN,
		);
		await settingsWindow("capture-secret")(main);
	},
	setup: async (ctx) => {
		await ctx.sleep(500);
	},
	items: [
		{
			id: "buttons.settings.secret-setting",
			component: "settings-page",
			surface: "settings",
			target: PAGE,
			before: (ctx) => tab(ctx, "capture-secret"),
			auto: "-settings-page-of-a-community-plugin$",
			// (A linked secret's button says Change.)
			places: {
				"link-button-settings-page-of-a-community-plugin": ".setting-secret-value:empty + button",
				"warning-icon-next-to-link-settings-page-of-a-community-plugin":
					".setting-item-control:has(.setting-secret-value:empty) .clickable-icon",
			},
		},
		dialog(
			"select-secret",
			async (ctx) => {
				await tab(ctx, "capture-secret");
				await press(ctx, ".vertical-tab-content button", "Link...");
			},
			{},
			{ auto: "(?<!clear-x-search-field)-select-secret-dialog$" },
		),
		dialog(
			"select-secret-search",
			async (ctx) => {
				await tab(ctx, "capture-secret");
				await press(ctx, ".vertical-tab-content button", "Link...");
				await typeIn(ctx, ".mod-secret .search-input-container input", "s");
			},
			{},
			{ auto: "^clear-x-search-field-select-secret-dialog$" },
		),
	],
	teardown: async (ctx) => {
		await ctx.js(
			"app.setting.close(); await app.plugins.disablePlugin('capture-secret'); delete app.plugins.manifests['capture-secret']; const a = app.vault.adapter; if (await a.exists('.obsidian/plugins/capture-secret')) await a.rmdir('.obsidian/plugins/capture-secret', true); await sleep(300);",
		);
	},
};

/** The rest of the desktop places, each with its own steps. */
const rest: Scene = {
	id: "buttons.rest",
	surface: "workspace",
	source: "buttons:rest",
	setup: async (ctx) => {
		await baseLayout(ctx);
		await contextNotes(ctx);
	},
	items: [
		{
			id: "buttons.slides.callout",
			component: "slides",
			surface: "slides",
			target: ".slides-container",
			full: true,
			before: async (ctx) => {
				await ctx.open("Buttons/P callout.md", "live");
				await ctx.command("slides:start");
				await ctx.sleep(1800);
			},
			places: {
				"fold-arrow-on-every-foldable-callout-slides-presentation":
					".slides-container .callout-fold",
			},
			auto: "^(up|down)-arrow-slides-presentation$",
		},
		{
			id: "buttons.lightbox",
			component: "image",
			surface: "lightbox",
			target: ".lightbox",
			before: async (ctx) => {
				await ctx.js("document.querySelector('.slides-close-btn')?.click(); await sleep(600);");
				await ctx.open("Buttons/P image.md", "reading");
				await ctx.sleep(800);
				await press(ctx, ".workspace-leaf.mod-active .markdown-reading-view .image-embed img");
				await waitFor(ctx, ".lightbox");
			},
			auto: "-image-viewer-zoomed-image$",
		},
		{
			id: "buttons.graph.local-settings",
			component: "graph-controls",
			surface: "graph",
			target: ".workspace-leaf-content[data-type='localgraph'] .graph-controls",
			before: async (ctx) => {
				await ctx.js(
					"document.querySelector('.lightbox .modal-close-button')?.click(); await sleep(400);",
				);
				await ctx.open("Markdown/Links.md", "live");
				await ctx.command("graph:open-local");
				await ctx.sleep(1800);
				await ctx.js(
					"const c = document.querySelector(`[data-type='localgraph'] .graph-controls`); if (c.classList.contains('is-close')) c.querySelector('.graph-controls-button.mod-open')?.click(); await sleep(500); for (const s of c.querySelectorAll('.tree-item.is-collapsed > .tree-item-self')) s.click(); await sleep(500); const add = c.querySelector('.graph-color-button-container button'); if (!c.querySelector('.graph-color-group')) add?.click(); await sleep(500);",
				);
			},
			auto: "(?<!clear-x-filters-search-field)-local-graph-settings-panel$",
		},
		{
			id: "buttons.graph.local-search",
			component: "graph-controls",
			surface: "graph",
			target: ".workspace-leaf-content[data-type='localgraph'] .graph-controls",
			before: async (ctx) => {
				await typeIn(ctx, "[data-type='localgraph'] .mod-search-setting input", "a");
			},
			auto: "^clear-x-filters-search-field-local-graph-settings-panel$",
		},
		{
			id: "buttons.outgoing.results",
			component: "search-result",
			surface: "right-sidebar",
			target: pane("outgoing-link"),
			before: async (ctx) => {
				await ctx.js("for (const l of app.workspace.getLeavesOfType('localgraph')) l.detach();");
				await results.setup(ctx);
				await showPane(ctx, "outgoing-link", "Buttons/Long note.md");
				await ctx.js(
					"const p = app.workspace.getLeavesOfType('outgoing-link')[0].view.outgoingLink; if (p.unlinkedCollapsed) p.toggleUnlinkedCollapsed(); await sleep(1800);",
				);
				await hover(ctx, ".outgoing-link-pane .search-result-file-match");
			},
			places: {
				"link-button-on-a-result-outgoing-links-pane-unlinked-mentions":
					".outgoing-link-pane .search-result-file-match-destination-file",
			},
			auto: "-outgoing-links-pane$",
		},
		{
			id: "buttons.web-viewer",
			component: "webviewer",
			surface: "view",
			target: leaf(".workspace-leaf-content[data-type='webviewer'] .view-header, .view-header"),
			before: async (ctx) => {
				await closeOverlays(ctx);
				await ctx.js(
					"app.setting?.close?.(); const l = app.workspace.getLeaf('tab'); await l.setViewState({ type: 'webviewer', state: { url: 'https://example.com/', navigate: true }, active: true }); app.workspace.setActiveLeaf(l, { focus: true }); await sleep(5000);",
				);
			},
			auto: "-web-viewer-header$",
		},
		{
			id: "buttons.file-properties.all",
			component: "metadata-container",
			surface: "right-sidebar",
			target: pane("file-properties"),
			before: (ctx) => showPane(ctx, "file-properties", "Buttons/P props.md"),
			auto: "-file-properties-pane$",
		},
		{
			id: "buttons.file-properties.broken",
			component: "metadata-container",
			surface: "right-sidebar",
			target: pane("file-properties"),
			before: (ctx) => showPane(ctx, "file-properties", "Buttons/P broken.md"),
			auto: "^show-source-button-file-properties-pane$",
		},
		...(["live", "reading"] as const).map(
			(mode): ItemDef => ({
				id: `buttons.footer-backlinks.link-${mode}`,
				component: "search-result",
				surface: mode === "live" ? "editor-live-preview" : "editor-reading-view",
				target:
					mode === "live" ? ".cm-sizer .embedded-backlinks" : ".mod-footer .embedded-backlinks",
				before: async (ctx) => {
					await ctx.js(
						"const p = app.internalPlugins.getPluginById('backlink').instance; if (!p.options.backlinkInDocument) app.commands.executeCommandById('backlink:toggle-backlinks-in-document'); await sleep(300);",
					);
					await ctx.js(
						`${makeNote("Buttons/Target.md", "# Target\n\nShort text.\n")} ${makeNote("Buttons/Mention.md", "It names Target here, without a link.\n")} await sleep(1200);`,
					);
					await ctx.open("Buttons/Target.md", mode);
					await ctx.sleep(1500);
					// The option is also kept per tab: turned on in this one.
					await ctx.js(
						"if (![...document.querySelectorAll('.embedded-backlinks')].some((e) => e.getClientRects().length)) { app.commands.executeCommandById('backlink:toggle-backlinks-in-document'); await sleep(1500); }",
					);
					await ctx.js(
						"const root = document; let e; for (let i = 0; i < 20 && !e; i++) { for (const v of root.querySelectorAll('.markdown-preview-view, .cm-scroller')) v.scrollTop = v.scrollHeight; await sleep(300); e = [...root.querySelectorAll('.embedded-backlinks')].find((x) => x.getClientRects().length); } if (!e) throw new Error('no backlinks at the bottom'); e.scrollIntoView({ block: 'end' }); await sleep(600); const un = [...e.querySelectorAll('.tree-item-self')].find((x) => /unlinked/i.test(x.textContent)); if (un?.classList.contains('is-collapsed') || !e.querySelector('.search-result-file-match-replace-button')) un?.click(); await sleep(1800);",
					);
				},
				auto: `^link-button-on-a-result-backlinks-in-a-note-${mode === "live" ? "editing" : "reading-view"}$`,
			}),
		),
		dialog(
			"add-exclusion",
			async (ctx) => {
				await ctx.js(
					"const p = app.internalPlugins.getPluginById('backlink').instance; if (p.options.backlinkInDocument) app.commands.executeCommandById('backlink:toggle-backlinks-in-document'); await sleep(300);",
				);
				await inWindowSettings(ctx, "file");
				await press(ctx, await markRow(ctx, "Excluded files"));
				await ctx.sleep(900);
				await press(
					ctx,
					".setting-page-content .clickable-icon[aria-label^='Add exclusion'], .setting-page .clickable-icon[aria-label^='Add exclusion'], .setting-page button",
				);
				await waitFor(ctx, ".mod-form-sheet");
			},
			{},
			{ auto: "-add-exclusion-dialog$" },
		),
	],
	teardown: async (ctx) => {
		await ctx.js(
			"document.querySelector('.slides-close-btn')?.click(); app.setting.close(); app.vault.setConfig('settingsPopoutWindow', true); const p = app.internalPlugins.getPluginById('backlink').instance; if (p.options.backlinkInDocument) app.commands.executeCommandById('backlink:toggle-backlinks-in-document'); for (const l of app.workspace.getLeavesOfType('localgraph')) l.detach(); await sleep(300);",
		);
	},
};

/**
 * Obsidian's Platform object as a phone or tablet's app reports it (isMobileApp, Android), through a
 * throwaway plugin. Emulation alone leaves isDesktopApp on, so some pages show desktop-only rows.
 */
async function asMobileApp(ctx: Ctx): Promise<void> {
	await ctx.js(
		"if (!window.__capPlatform) { const a = app.vault.adapter; const dir = '.obsidian/plugins/capture-platform'; if (!(await a.exists(dir))) await a.mkdir(dir); await a.write(dir + '/manifest.json', JSON.stringify({ id: 'capture-platform', name: 'P', version: '1.0.0', minAppVersion: '1.0.0', description: '', author: '' })); await a.write(dir + '/main.js', \"const o = require('obsidian'); window.__capPlatform = o.Platform; module.exports = class extends o.Plugin {};\"); await app.plugins.loadManifests(); await app.plugins.enablePlugin('capture-platform'); await sleep(300); delete app.plugins.manifests['capture-platform']; } Object.assign(window.__capPlatform, { isDesktopApp: false, isMobileApp: true, isAndroidApp: true }); for (const t of app.setting.settingTabs ?? []) t.update?.();",
	);
}
async function asDesktopApp(ctx: Ctx): Promise<void> {
	await ctx.js(
		"if (window.__capPlatform) Object.assign(window.__capPlatform, { isDesktopApp: true, isMobileApp: false, isAndroidApp: false });",
	);
}
async function mobileClear(ctx: Ctx): Promise<void> {
	await asDesktopApp(ctx);
	for (let i = 0; i < 6; i++) {
		const open = await ctx.js<number>(
			"return cap.overlays() + (app.mobileTabSwitcher?.isVisible ? 1 : 0);",
		);
		if (!open) break;
		await ctx.js(
			"app.mobileTabSwitcher?.isVisible && app.mobileTabSwitcher.hide(); app.setting?.close?.();",
		);
		await ctx.page.keyboard.press("Escape");
		await ctx.sleep(250);
	}
	await ctx.js(
		"app.workspace.leftSplit.collapse?.(); app.workspace.rightSplit.collapse?.(); document.activeElement?.blur?.(); for (const n of document.querySelectorAll('.notice')) n.click(); await sleep(500);",
	);
}
/** Settings at a page, as in the mobile app. */
async function mobileSettings(ctx: Ctx, page: string): Promise<void> {
	await mobileClear(ctx);
	await asMobileApp(ctx);
	await ctx.js("app.setting.open(); await sleep(1200);");
	if (page)
		await ctx.js(
			"app.setting.openTabById(arg); app.setting.activeTab.update?.(); await sleep(1200);",
			page,
		);
}
async function tapRow(ctx: Ctx, name: string, sel = ""): Promise<void> {
	const r = await markRow(ctx, name);
	await press(ctx, sel ? `${r} ${sel}` : r);
	await ctx.sleep(900);
}

function mobileButtons(size: "phone" | "tablet"): Scene {
	const phone = size === "phone";
	const where = (slug: string) => `${slug}-${size}$`;
	const full: Partial<ItemDef> = { full: true, surface: `mobile-${size}` };
	const note = async (ctx: Ctx, file: string, mode: "live" | "reading") => {
		await mobileClear(ctx);
		await ctx.open(file, mode);
		await ctx.js("document.activeElement?.blur?.(); await sleep(900);");
	};
	const item = (
		id: string,
		before: (ctx: Ctx) => Promise<void>,
		places: Record<string, Target> | string,
		extra: Partial<ItemDef> = {},
	): ItemDef => ({
		id: `buttons.${size}.${id}`,
		component: "workspace",
		target: "body",
		...full,
		before,
		...(typeof places === "string" ? { auto: places } : { places }),
		...extra,
	});
	const prompt = (id: string, place: string, before: (ctx: Ctx) => Promise<void>): ItemDef =>
		item(
			id,
			async (ctx) => {
				await before(ctx);
				await waitFor(ctx, ".prompt");
				await ctx.page.keyboard.type("e", { delay: 40 });
				await ctx.sleep(800);
			},
			{ [`${place}-${size}`]: ".prompt .search-input-clear-button" },
			{ target: ".prompt" },
		);
	const modal: Partial<ItemDef> = { target: { sel: ".modal", in: "modal" } };
	// A sheet over another one: its rounded corners show the one under it.
	const over: Partial<ItemDef> = { target: "body" };
	const drawer = async (ctx: Ctx, type: string, file: string) => {
		await note(ctx, file, "live");
		await ctx.js(
			"let l = app.workspace.getLeavesOfType(arg)[0]; if (!l) { l = app.workspace.getRightLeaf(false); await l.setViewState({ type: arg, active: true }); } await app.workspace.revealLeaf(l); await sleep(1500);",
			type,
		);
	};
	return {
		id: `buttons.${size}`,
		surface: `mobile-${size}`,
		source: "buttons:mobile",
		mobile: size,
		setup: async (ctx) => {
			await ctx.sleep(500);
			// Dark whatever the platform reports ("Adapt to system" asks the device on a phone).
			await ctx.js(
				"app.vault.setConfig('theme', 'obsidian'); app.updateTheme?.(); await sleep(500);",
			);
			await contextNotes(ctx);
			await ctx.js(
				`${makeNote("Buttons/Phone note.md", "## A heading\n\nText under it.\n\n> [!note] A callout\n> Text in it.\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\n```js\nconst wind = 1;\n```\n\nText after.\n")} await sleep(1000);`,
			);
		},
		items: [
			item(
				"backlinks-search",
				async (ctx) => {
					await drawer(ctx, "backlink", "Markdown/Headings.md");
					await press(ctx, `${pane("backlink")} .clickable-icon[aria-label='Show search filter']`);
					await typeIn(ctx, `${pane("backlink")} .search-input-container input`);
				},
				where("^clear-x-search-field-backlinks-pane"),
			),
			item(
				"pane-list",
				async (ctx) => {
					await mobileClear(ctx);
					await ctx.js("app.workspace.rightSplit.expand(); await sleep(1000);");
					await press(
						ctx,
						".workspace-drawer.mod-right .workspace-tab-header-inner-chevron, .workspace-drawer.mod-right .workspace-drawer-active-tab-header",
					);
					await ctx.sleep(500);
				},
				where("-entry-in-the-pane-list-right-drawer"),
			),
			item(
				"base-search",
				async (ctx) => {
					await mobileClear(ctx);
					await ctx.js(
						"await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath('Buttons/V list.base')); await sleep(1500);",
					);
					await press(ctx, ".workspace-leaf.mod-active .bases-toolbar-search");
					await typeIn(ctx, ".bases-search-row input, .document-search-input input");
				},
				where("^clear-x-search-field-base-search-row"),
			),
			item(
				phone ? "display-sheet" : "properties-popup",
				async (ctx) => {
					await mobileClear(ctx);
					await ctx.js(
						"await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath('Buttons/V list.base')); await sleep(1500);",
					);
					await press(
						ctx,
						phone
							? ".workspace-leaf.mod-active .bases-toolbar-display-menu"
							: ".workspace-leaf.mod-active .bases-toolbar-properties-menu",
					);
					await ctx.sleep(700);
					const field = ".menu .search-input-container input";
					if (!(await ctx.js<boolean>(`${SHOWN} return !!shown(arg);`, field))) {
						const at = await ctx.js<[number, number] | null>(
							"const e = [...document.querySelectorAll('.menu *')].find((x) => x.getClientRects().length && /^Properties\\d*$/.test(x.textContent.trim())); if (!e) return null; const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2];",
						);
						if (at) await ctx.page.mouse.click(at[0], at[1]);
						await ctx.sleep(900);
					}
					await typeIn(ctx, field);
				},
				where(
					phone
						? "^clear-x-search-field-display-sheet-of-a-base"
						: "^clear-x-search-field-properties-popup-of-a-base",
				),
			),
			item(
				"base-table",
				async (ctx) => {
					await mobileClear(ctx);
					await ctx.js(
						"await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath('Buttons/V table.base')); await sleep(1800);",
					);
				},
				where("-base-table"),
			),
			item(
				"reading-code",
				(ctx) => note(ctx, "Buttons/P code.md", "reading"),
				where("^copy-code-button-note-reading-view"),
			),
			item(
				"reading-folds",
				async (ctx) => {
					await note(ctx, "Buttons/Phone note.md", "reading");
					await ctx.js(
						"const e = document.querySelector('.workspace-leaf.mod-active .markdown-reading-view .heading-collapse-indicator'); if (!e.closest('.is-collapsed')) e.click(); await sleep(700);",
					);
				},
				where("^(fold-arrow-on-every-heading|copy-code-button)-note-reading-view"),
				{
					note: "A folded heading: a touch screen does not hover, so its arrow only shows while folded.",
				},
			),
			item(
				"reading-properties",
				async (ctx) => {
					await note(ctx, "Buttons/P props.md", "reading");
					await ctx.js(
						"const e = document.querySelector('.workspace-leaf.mod-active .markdown-reading-view .metadata-properties-heading'); if (!e.parentElement.classList.contains('is-collapsed')) e.click(); await sleep(700);",
					);
				},
				where("^fold-arrow-on-the-properties-heading-note-reading-view-properties"),
			),
			item(
				"reading-warning",
				(ctx) => note(ctx, "Markdown/Gaps.md", "reading"),
				where("^wrong-type-warning-icon-on-a-property-note-reading-view-properties"),
			),
			item(
				"live-folds",
				async (ctx) => {
					await note(ctx, "Buttons/Phone note.md", "live");
					await ctx.js(
						"const e = app.workspace.activeEditor.editor; e.setCursor({ line: 0, ch: 3 }); if (!document.querySelector('.workspace-leaf.mod-active .cm-fold-indicator.is-collapsed')) app.commands.executeCommandById('editor:toggle-fold'); document.activeElement?.blur?.(); await sleep(800);",
					);
				},
				where("^fold-arrow-on-every-heading-note-live-preview"),
				{
					note: "A folded heading: a touch screen does not hover, so its arrow only shows while folded.",
				},
			),
			item(
				"live-table",
				async (ctx) => {
					await note(ctx, "Buttons/P table.md", "live");
					await press(ctx, ".workspace-leaf.mod-active .cm-table-widget td");
					await ctx.sleep(900);
				},
				where("-note-live-preview"),
			),
			item(
				"live-callout",
				(ctx) => note(ctx, "Buttons/P callout.md", "live"),
				where("^edit-this-block-icon-on-a-callout-note-live-preview"),
			),
			item(
				"live-properties",
				async (ctx) => {
					await note(ctx, "Buttons/P props.md", "live");
					await ctx.js(
						"const e = document.querySelector('.workspace-leaf.mod-active .cm-sizer .metadata-properties-heading'); if (e.parentElement.classList.contains('is-collapsed')) e.click(); document.activeElement?.blur?.(); await sleep(700);",
					);
				},
				where("-note-live-preview-properties"),
			),
			item(
				"live-properties-folded",
				async (ctx) => {
					await note(ctx, "Buttons/P props.md", "live");
					await ctx.js(
						"const e = document.querySelector('.workspace-leaf.mod-active .cm-sizer .metadata-properties-heading'); if (!e.parentElement.classList.contains('is-collapsed')) e.click(); document.activeElement?.blur?.(); await sleep(700);",
					);
				},
				where("^fold-arrow-on-the-properties-heading-note-live-preview-properties"),
			),
			item(
				"settings-search",
				async (ctx) => {
					await mobileSettings(ctx, "");
					await typeIn(
						ctx,
						".setting-search-container input, .modal.mod-settings .search-input-container input",
					);
				},
				where("^clear-x-settings-window-search-field"),
				modal,
			),
			...(phone
				? [
						item(
							"settings-page",
							(ctx) => mobileSettings(ctx, "editor"),
							where("^back-arrow-settings-window"),
							modal,
						),
					]
				: []),
			item(
				"settings-general",
				(ctx) => mobileSettings(ctx, "about"),
				{
					...Object.fromEntries(
						(
							[
								["log-in-button", "Log in"],
								["sign-up-button", "Sign up"],
								["activate-button", "Activate"],
								["purchase-button", "Purchase"],
								["open-button", "Open"],
							] as const
						).map(([id, text]) => [
							`${id}-settings-general-${size}`,
							{ sel: ".setting-item-control button", text },
						]),
					),
					[`check-now-icon-settings-general-${size}`]: {
						sel: ".setting-item-control .clickable-icon[aria-label^='Check now']",
					},
				},
				{
					...modal,
					note: "Obsidian's Platform reports the mobile app here, so the page is the mobile one.",
				},
			),
			item(
				"settings-language",
				async (ctx) => {
					await mobileSettings(ctx, "about");
					await choose(ctx, `${await markRow(ctx, "Language")} select`, 1);
					await markRow(ctx, "Language");
				},
				where("^relaunch-button-language-row-settings-general"),
				modal,
			),
			item(
				"settings-interface",
				async (ctx) => {
					await mobileSettings(ctx, "interface");
					await markRow(ctx, "Mobile quick action").catch(() => undefined);
				},
				where("-settings-interface"),
				modal,
			),
			item(
				"settings-toolbar",
				async (ctx) => {
					await mobileSettings(ctx, "interface");
					await tapRow(ctx, "Configure mobile toolbar").catch(() => tapRow(ctx, "Mobile toolbar"));
				},
				{
					[`remove-x-icon-on-a-toolbar-row-settings-interface-configure-mobile-toolbar-${size}`]:
						"",
					[`add-a-command-row-settings-interface-configure-mobile-toolbar-${size}`]: {
						sel: ".setting-page-content .setting-item",
						text: "Add a command",
					},
				},
				modal,
			),
			prompt("add-command", "clear-x-add-command-prompt", async (ctx) => {
				await mobileSettings(ctx, "interface");
				await tapRow(ctx, "Configure mobile toolbar").catch(() => tapRow(ctx, "Mobile toolbar"));
				await ctx.js(
					"const e = [...document.querySelectorAll('.setting-page-content .setting-item')].find((x) => /^Add a command/.test(x.textContent.trim())); e.scrollIntoView({ block: 'center' }); await sleep(300); e.click(); await sleep(800);",
				);
			}),
			prompt("choose-file", "clear-x-choose-file-to-insert-prompt", async (ctx) => {
				await note(ctx, "Markdown/Links.md", "live");
				await ctx.js("app.shareReceiver.handleShareText('Shared text'); await sleep(900);");
				await pressItem(ctx, "Choose");
			}),
			item(
				"open-link-notice",
				async (ctx) => {
					await mobileClear(ctx);
					await asMobileApp(ctx);
					await ctx.js(
						"app.internalPlugins.getPluginById('webviewer').instance.openUrl('sample:not-a-web-page', false); await sleep(900);",
					);
				},
				{
					[`settings-button-on-the-open-link-notice-notice-${size}`]: {
						sel: ".notice-cta",
						text: "Settings",
					},
				},
				{ target: ".notice:has(.notice-cta)" },
			),
			prompt("quick-action", "clear-x-mobile-quick-action-prompt", async (ctx) => {
				await mobileClear(ctx);
				await ctx.command("mobile:quick-action");
				await ctx.sleep(800);
			}),
			prompt("quick-switcher", "clear-x-quick-switcher", async (ctx) => {
				await mobileClear(ctx);
				await ctx.command("switcher:open");
				await ctx.sleep(800);
			}),
			prompt("change-vault", "clear-x-change-vault-prompt", async (ctx) => {
				await mobileClear(ctx);
				await ctx.js(
					"const c = Object.values(app.commands.commands).find((x) => /^Change vault/.test(x.name)); app.commands.executeCommandById(c.id); await sleep(800);",
				);
			}),
			item(
				"settings-palette",
				(ctx) => mobileSettings(ctx, "command-palette"),
				{
					[`add-a-command-row-settings-command-palette-${size}`]: {
						sel: ".modal.mod-settings .setting-item",
						text: "Add a command",
					},
				},
				modal,
			),
			item(
				"settings-excluded",
				async (ctx) => {
					await mobileSettings(ctx, "file");
					await tapRow(ctx, "Excluded files");
				},
				{
					[`add-exclusion-row-settings-files-and-links-excluded-files-${size}`]: {
						sel: ".setting-page-content .setting-item",
						text: "Add exclusion",
					},
				},
				modal,
			),
			...(phone
				? [
						item(
							"add-exclusion",
							async (ctx) => {
								await mobileSettings(ctx, "file");
								await tapRow(ctx, "Excluded files");
								await ctx.js(
									"const e = [...document.querySelectorAll('.setting-page-content .setting-item')].find((x) => /^Add exclusion/.test(x.textContent.trim())); e.click(); await sleep(1200);",
								);
							},
							where("-form-sheet-add-exclusion"),
							over,
						),
						item(
							"bookmark",
							async (ctx) => {
								await note(ctx, "Markdown/Links.md", "live");
								await ctx.command("bookmarks:bookmark-current-view");
								await ctx.sleep(1200);
							},
							where("-in-the-title-bar-bookmark-dialog"),
							modal,
						),
						item(
							"bookmark-again",
							async (ctx) => {
								await note(ctx, "Markdown/Kitchen sink.md", "live");
								await ctx.command("bookmarks:bookmark-current-view");
								await ctx.sleep(1200);
							},
							where("^remove-button-bookmark-dialog"),
							modal,
						),
						item(
							"file-recovery",
							async (ctx) => {
								await mobileClear(ctx);
								await ctx.js(
									"const p = app.internalPlugins.getEnabledPluginById('file-recovery'); const f = app.vault.getAbstractFileByPath('Markdown/Links.md'); await p.forceAdd(f.path, 'An older text of this note.'); await sleep(500); app.commands.executeCommandById('file-recovery:open'); await sleep(1500);",
								);
								await ctx.js(
									"const at = (re) => [...document.querySelectorAll('.modal *')].filter((x) => x.getClientRects().length && re.test(x.textContent.trim())).at(-1); (at(/^Markdown\\/Links/) ?? at(/^Links/))?.click(); await sleep(1000); at(/^\\w+, \\w+ \\d+, 2026/)?.click(); await sleep(1200);",
								);
							},
							where("^back-arrow-file-recovery-window"),
							modal,
						),
						item(
							"community-plugin",
							async (ctx) => {
								await mobileSettings(ctx, "community-plugins");
								await press(ctx, ".modal.mod-settings button", "Browse");
								await waitFor(ctx, ".community-item", 20000);
								await ctx.js(
									"const i = document.querySelector('.mod-community-modal input[type=search], .mod-community-modal .search-input-container input'); i.value = 'Advanced Tables'; i.dispatchEvent(new Event('input', { bubbles: true })); await sleep(1500); [...document.querySelectorAll('.community-item')].find((e) => e.querySelector('.community-item-name')?.textContent.trim().startsWith('Advanced Tables'))?.click(); await sleep(3000);",
								);
							},
							where("^back-arrow-community-plugins-browser"),
							over,
						),
						item(
							"community-theme",
							async (ctx) => {
								await mobileSettings(ctx, "appearance");
								await press(ctx, ".modal.mod-settings button", "Manage");
								await waitFor(ctx, ".community-item", 20000);
								await ctx.js(
									"const i = document.querySelector('.mod-community-modal input[type=search], .mod-community-modal .search-input-container input'); i.value = 'Minimal'; i.dispatchEvent(new Event('input', { bubbles: true })); await sleep(1500); [...document.querySelectorAll('.community-item')].find((e) => e.querySelector('.community-item-name')?.textContent.trim().startsWith('Minimal'))?.click(); await sleep(3000);",
								);
							},
							where("^back-arrow-community-themes-browser"),
							over,
						),
						item(
							"pdf-annotation",
							async (ctx) => {
								await mobileClear(ctx);
								await ctx.js(
									"await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath('Attachments/annotations.pdf')); await sleep(3000);",
								);
								await press(
									ctx,
									".annotationLayer section[data-annotation-id], .annotationLayer .highlightAnnotation, .annotationLayer section",
								);
								await ctx.sleep(900);
							},
							where("-pdf-annotation-sheet"),
							modal,
						),
					]
				: []),
			item(
				"tab-switcher",
				async (ctx) => {
					await note(ctx, "Markdown/Links.md", "reading");
					await ctx.js(
						"const l = app.workspace.getLeaf('tab'); await l.openFile(app.vault.getAbstractFileByPath('Markdown/Headings.md')); await sleep(800); app.mobileTabSwitcher.show(); await sleep(1800);",
					);
				},
				where("^close-x-on-every-tab-card-tab-switcher"),
			),
			item(
				"search-options",
				async (ctx) => {
					await mobileClear(ctx);
					await ctx.command("global-search:open");
					await ctx.sleep(1500);
					await press(ctx, `${pane("search")} .search-input-container input`);
				},
				where("^search-options-arrow-search-pane"),
			),
			item(
				"quick-action-notice",
				async (ctx) => {
					await note(ctx, "Markdown/Links.md", "reading");
					await ctx.js(
						"window.__capPull ??= app.vault.getConfig('mobilePullAction'); app.vault.setConfig('mobilePullAction', 'missing:command'); await sleep(300); const c = app.workspace.containerEl; const v = document.querySelector('.workspace-leaf.mod-active .view-content .markdown-preview-view') ?? c; const r = v.getBoundingClientRect(); const x = r.x + r.width / 2; const t = (y) => new Touch({ identifier: 1, target: v, clientX: x, clientY: y, pageX: x, pageY: y, screenX: x, screenY: y }); const fire = (type, y) => v.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: type === 'touchend' ? [] : [t(y)], targetTouches: type === 'touchend' ? [] : [t(y)], changedTouches: [t(y)] })); navigator.vibrate ??= () => true; fire('touchstart', 120); for (let y = 125; y < 480; y += 12) { fire('touchmove', y); await sleep(16); } await sleep(100); fire('touchend', 480); await sleep(800);",
					);
				},
				where("^configure-button-on-the-missing-quick-action-notice-notice"),
				{ target: ".notice" },
			),
		],
		teardown: async (ctx) => {
			await mobileClear(ctx);
			await ctx.js(
				"if (window.__capPull) app.vault.setConfig('mobilePullAction', window.__capPull); localStorage.removeItem('language');",
			);
		},
	};
}

/** Throwaway plugins that make a start slow, hang or fail (JS of their onload). */
const PLATFORM =
	"Object.assign(require('obsidian').Platform, { isDesktopApp: false, isMobileApp: true, isAndroidApp: true });";
const START: Record<string, Record<string, string>> = {
	hang: { "capture-hang": "await new Promise(() => {});" },
	slow: {
		"capture-slow": "const t = Date.now(); while (Date.now() - t < 9000);",
	},
	fail: {
		"capture-fail":
			"this.app.vault.load = async () => { throw new Error('a sample failure'); }; this.app.workspace.loadLayout = this.app.vault.load;",
	},
	// The mobile app's own start screen, shown after 20 seconds; then a second plugin hangs.
	mobile: {
		"capture-a": `${PLATFORM} await new Promise((r) => setTimeout(r, 32000));`,
		"capture-b": "await new Promise(() => {});",
	},
	mobilefail: {
		"capture-fail": `${PLATFORM} this.app.vault.load = async () => { throw new Error('a sample failure'); };`,
	},
};
async function startWith(ctx: Ctx, kind: string): Promise<void> {
	await ctx.js(
		"const a = app.vault.adapter; const ids = Object.keys(arg); const list = JSON.parse(await a.read('.obsidian/community-plugins.json')).filter((x) => !/^capture-/.test(x)); for (const [id, body] of Object.entries(arg)) { const dir = '.obsidian/plugins/' + id; if (!(await a.exists(dir))) await a.mkdir(dir); await a.write(dir + '/manifest.json', JSON.stringify({ id, name: 'Sample plugin', version: '1.0.0', minAppVersion: '1.0.0', description: '', author: '' })); await a.write(dir + '/main.js', \"module.exports = class extends require('obsidian').Plugin { async onload() { \" + body + ' } };'); } await a.write('.obsidian/community-plugins.json', JSON.stringify([...list, ...ids])); app.saveLocalStorage('slow-startup-check', '1');",
		START[kind],
	);
	await ctx.page.evaluate("setTimeout(() => location.reload(), 50)");
	await ctx.sleep(2500);
	await ctx.page.evaluate(INPAGE);
}
/** Back to a normal start: the plugins go through Node, whatever state the app is in. */
async function startNormally(ctx: Ctx): Promise<void> {
	await ctx.page.evaluate(
		"(() => { const fs = require('fs'), path = require('path'); const root = app.vault.adapter.basePath; const f = path.join(root, '.obsidian/community-plugins.json'); const list = JSON.parse(fs.readFileSync(f, 'utf8')).filter((x) => !/^capture-/.test(x)); fs.writeFileSync(f, JSON.stringify(list)); for (const d of fs.readdirSync(path.join(root, '.obsidian/plugins'))) if (/^capture-(hang|slow|fail|a|b|platform)$/.test(d)) fs.rmSync(path.join(root, '.obsidian/plugins', d), { recursive: true }); setTimeout(() => location.reload(), 50); })()",
	);
	await ctx.sleep(1500);
	await ctx.page.waitForFunction("window.app?.workspace?.layoutReady === true", null, {
		timeout: 60000,
	});
	await ctx.page.evaluate(INPAGE);
	await ctx.sleep(500);
}
const startItem = (
	id: string,
	kind: string,
	wait: string,
	ms: number,
	auto: string,
	extra: Partial<ItemDef>,
): ItemDef => ({
	id: `buttons.start.${id}`,
	component: "modal",
	surface: "startup",
	target: { sel: ".modal", in: "modal" },
	// The page keeps starting by design.
	changing: true,
	before: async (ctx) => {
		if (kind) await startWith(ctx, kind);
		await ctx.page.waitForSelector(wait, { timeout: ms });
		await ctx.page.evaluate(INPAGE);
		await ctx.js(
			"if (arg) for (let i = 0; i < 100 && !cap.find(arg); i++) await sleep(150); await sleep(600);",
			extra.target ?? null,
		);
	},
	auto,
	note: "A throwaway plugin makes this start slow, hang or fail; the screen is Obsidian's own.",
	...extra,
});
const dialogButtons = (where: string): Record<string, Target> =>
	Object.fromEntries(
		Object.entries({
			"reload-app-button": "Reload app",
			"reload-app-in-restricted-mode-button": "Reload app in Restricted Mode",
			"open-another-vault-button": "Open another vault",
		}).map(([k, text]) => [`${k}-${where}`, { sel: ".modal button", text, in: "modal" } as Target]),
	);
const noticeTarget = (place: string, text: string): Partial<ItemDef> => ({
	target: { sel: ".notice-cta", text, closest: ".notice" },
	component: "notice",
	places: { [place]: { sel: ".notice-cta", text } },
});
const startup: Scene = {
	id: "buttons.startup",
	surface: "startup",
	source: "buttons:startup",
	setup: baseLayout,
	items: [
		startItem(
			"hang-notice",
			"hang",
			".notice .notice-cta",
			20000,
			"^$",
			noticeTarget("disable-button-on-the-hanging-plugin-notice-notice", "Disable"),
		),
		startItem("slow", "", ".modal button", 40000, "^close-x-slow-start-dialog$", {
			places: dialogButtons("slow-start-dialog"),
		}),
		startItem("error", "fail", ".modal button", 30000, "^close-x-startup-error-dialog$", {
			places: dialogButtons("startup-error-dialog"),
		}),
		{
			...startItem(
				"manual-update",
				"",
				".notice .notice-cta",
				40000,
				"^$",
				noticeTarget("download-button-on-the-manual-update-notice-notice", "Download"),
			),
			before: async (ctx) => {
				await startNormally(ctx);
				// The update check's answer, once: this installer needs a manual update.
				await ctx.page.addInitScript(
					"try { if (localStorage.getItem('capManual')) { localStorage.removeItem('capManual'); const ipc = require('electron').ipcRenderer; const o = ipc.sendSync; ipc.sendSync = function (c, ...a) { return c === 'update' ? 'update-manual-required' : o.call(ipc, c, ...a); }; } } catch {}",
				);
				await ctx.page.evaluate(
					"localStorage.setItem('capManual', '1'); setTimeout(() => location.reload(), 50)",
				);
				await ctx.sleep(1500);
				await ctx.page.waitForFunction(
					"[...document.querySelectorAll('.notice-cta')].some((e) => e.textContent === 'Download')",
					null,
					{ timeout: 40000 },
				);
				await ctx.page.evaluate(INPAGE);
				await ctx.sleep(600);
			},
			synthetic: "the update check answers that a manual update is needed",
		},
		startItem(
			"slow-notice",
			"slow",
			".notice .notice-cta",
			40000,
			"^$",
			noticeTarget("view-button-on-the-slow-startup-notice-notice", "View"),
		),
	],
	teardown: startNormally,
};
const mobileStartup = (size: "phone" | "tablet"): Scene => ({
	id: `buttons.startup-${size}`,
	surface: `mobile-${size}`,
	source: "buttons:startup",
	mobile: size,
	setup: async (ctx) => {
		await ctx.js(
			"app.vault.setConfig('theme', 'obsidian'); app.updateTheme?.(); await sleep(300);",
		);
	},
	items: [
		startItem(`${size}-slow`, "mobile", ".progress-bar-button-container button", 40000, "^$", {
			target: ".progress-bar-container",
			component: "progress-bar",
			places: Object.fromEntries(
				Object.entries({
					"reload-app-button": "Reload app",
					"reload-app-in-restricted-mode-button": "Reload app in Restricted Mode",
					"open-another-vault-button": "Open another vault",
				}).map(([k, text]) => [
					`${k}-startup-screen-${size}`,
					{ sel: ".progress-bar-button-container button", text },
				]),
			),
		}),
		startItem(
			`${size}-hang`,
			"",
			".progress-bar-context-button button",
			40000,
			`^disable-button-startup-screen-${size}$`,
			{ target: ".progress-bar-container", component: "progress-bar" },
		),
		startItem(`${size}-fail`, "mobilefail", ".progress-bar-button-container button", 30000, "^$", {
			target: ".progress-bar-container",
			component: "progress-bar",
			places: Object.fromEntries(
				Object.entries({
					"reload-app-button": "Reload app",
					"reload-app-in-restricted-mode-button": "Reload app in Restricted Mode",
					"open-another-vault-button": "Open another vault",
				}).map(([k, text]) => [
					`${k}-startup-failure-screen-${size}`,
					{ sel: ".progress-bar-button-container button", text },
				]),
			),
		}),
	],
	teardown: startNormally,
});

const chooserPage = (id: string, before: (ctx: Ctx) => Promise<void>, auto: string): ItemDef => ({
	id: `buttons.chooser.${id}`,
	component: "starter",
	surface: "vault-chooser",
	target: "body",
	full: true,
	before,
	auto,
});
const chooser: Scene = {
	id: "buttons.chooser",
	surface: "vault-chooser",
	source: "buttons:vault-chooser",
	window: "starter",
	opener: async (main) => {
		await main.command("app:open-vault");
	},
	setup: async (ctx) => {
		await ctx.sleep(1500);
	},
	items: [
		chooserPage(
			"create",
			async (ctx) => {
				await press(ctx, ".mod-open-vault button", "Create");
				await ctx.sleep(1200);
			},
			"-vault-chooser-create-vault-page$",
		),
		chooserPage(
			"sign-in",
			async (ctx) => {
				await press(ctx, ".mod-create-vault .back-button");
				await ctx.sleep(1000);
				await press(ctx, ".mod-open-vault button", "Sign in");
				await ctx.sleep(1200);
			},
			"-vault-chooser-sign-in-page$",
		),
		{
			...chooserPage(
				"no-vault",
				async (ctx) => {
					await ctx.page.addInitScript(
						"try { const ipc = require('electron').ipcRenderer; const o = ipc.sendSync; ipc.sendSync = function (c, ...a) { return c === 'vault-list' ? {} : o.call(ipc, c, ...a); }; } catch {}",
					);
					await ctx.page.reload();
					await ctx.sleep(2500);
					await ctx.page.evaluate(INPAGE);
				},
				"^quick-start-button-vault-chooser$",
			),
			synthetic: "the chooser's vault list answers empty, as on a first start",
		},
	],
};

export function buttonScenes(): Scene[] {
	const scenes = [
		communityOffline,
		panes,
		results,
		footerBacklinks,
		embeds,
		bases,
		dialogs,
		canvas,
		prompts,
		commandPrompts,
		settings,
		secrets,
		community,
		notices,
		single,
		exportProgress,
		popoutTab,
		contexts,
		cards,
		newNote,
		footnotes,
		rest,
		chooser,
		startup,
		mobileButtons("phone"),
		mobileButtons("tablet"),
		mobileStartup("phone"),
		mobileStartup("tablet"),
	];
	// The pointer does not stay on what a step clicked (it would show hovered), except where it is the
	// point: hovered items, and page previews, which close when it leaves them.
	const park = (item: ItemDef): ItemDef => {
		const before = item.before;
		if (!before || item.pointer || item.target === POPOVER) return item;
		return {
			...item,
			before: async (ctx) => {
				await before(ctx);
				await ctx.page.mouse.move(await ctx.js<number>("return Math.round(innerWidth / 2);"), 1);
				await ctx.sleep(250);
			},
		};
	};
	return scenes.map((s) => ({ ...s, items: s.items.map(park) }));
}
