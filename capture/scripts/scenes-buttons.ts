// The extra button set: buttons no fixture of the main set shows (only hidden copies, or a state or
// dialog no scene there reaches). Own list, own fixtures (see capture-buttons.ts); the main set and
// its checklist know nothing of it. Each item names the workbench places it shows (ItemDef.places).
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
				places: { [place]: `.mod-right-split .workspace-tab-header[data-type='${type}']` },
			}),
		),
		{
			id: "buttons.file-properties.wrong-type",
			component: "property",
			surface: "right-sidebar",
			target: pane("file-properties"),
			expect: ":has(.metadata-property-warning-icon)",
			before: (ctx) => showPane(ctx, "file-properties", "Markdown/Gaps.md"),
			places: { "wrong-type-warning-icon-on-a-property-file-properties-pane": "" },
		},
		{
			id: "buttons.unknown-view",
			component: "empty-state",
			surface: "workspace",
			target: { sel: ".workspace-leaf-content.mod-unknown, .mod-unknown", in: "leaf" },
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
	let pdf = "%PDF-1.4\n";
	const at = objects.map((o, i) => {
		const start = pdf.length;
		pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
		return `${String(start).padStart(10, "0")} 00000 n \n`;
	});
	const start = pdf.length;
	return `${pdf}xref\n0 7\n0000000000 65535 f \n${at.join("")}trailer << /Size 7 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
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
				places: { [place]: leaf(".bases-search-row .search-input-clear-button") },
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
			places: { "link-button-on-a-result-backlinks-pane-unlinked-mentions": "" },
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
		[`close-x-${dialog}`]: { sel: ".modal-header-button, .modal-close-button", in: "modal" },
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
	await ctx.page.mouse.click(x + Math.min(w / 2, 60), y + h / 2, { button: "right" });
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
			dialogPlaces("delete-file-dialog", { "delete-button": "Delete", "cancel-button": "Cancel" }),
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
			dialogPlaces("merge-file-dialog", { "merge-button": "Merge", "cancel-button": "Cancel" }),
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
			dialogPlaces("merge-property-dialog", { "save-button": "Save", "cancel-button": "Cancel" }),
		),
		dialog(
			"rename-heading",
			async (ctx) => {
				await ctx.open("Buttons/Linker.md", "live");
				await editorMenu(ctx, "# Linker", "Rename this heading");
			},
			dialogPlaces("rename-heading-dialog", { "save-button": "Save", "cancel-button": "Cancel" }),
		),
		dialog(
			"rename-block-id",
			async (ctx) => {
				await ctx.js(makeNote("Buttons/Block.md", "# Block\n\nA line. ^my-block\n"));
				await ctx.open("Buttons/Block.md", "live");
				await ctx.sleep(600);
				await editorMenu(ctx, "^my-block", "Rename this block");
			},
			dialogPlaces("rename-block-id-dialog", { "save-button": "Save", "cancel-button": "Cancel" }),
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
			dialogPlaces("note-title-dialog", { "save-button": "Save", "cancel-button": "Cancel" }),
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
		{ id: "t1", type: "text", text: "A text card", x: 0, y: 0, width: 240, height: 120 },
		{ id: "f1", type: "file", file: "Markdown/Headings.md", x: 280, y: 0, width: 300, height: 300 },
		{ id: "f2", type: "file", file: "Markdown/Code.md", x: 620, y: 0, width: 340, height: 400 },
		{ id: "f3", type: "file", file: "Markdown/Gaps.md", x: -380, y: 0, width: 340, height: 400 },
		{ id: "b1", type: "file", file: "Base.base", x: -380, y: 440, width: 500, height: 260 },
		{
			id: "p1",
			type: "file",
			file: "Attachments/sample.pdf",
			x: 160,
			y: 440,
			width: 420,
			height: 300,
		},
		{ id: "g1", type: "group", label: "Group", x: 620, y: 440, width: 300, height: 220 },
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
				await ctx.page.mouse.click(x + w - 60, y + h / 2 + 60, { button: "right" });
				await ctx.sleep(500);
				await pressItem(ctx, "Add web page");
			},
			dialogPlaces("enter-url-dialog", { "save-button": "Save", "cancel-button": "Cancel" }),
		),
		dialog(
			"convert-to-file",
			(ctx) => cardMenu(ctx, "t1", "Convert to file"),
			dialogPlaces("convert-to-file-dialog", { "save-button": "Save", "cancel-button": "Cancel" }),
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
					".canvas-node-content.pdf-embed .clickable-icon[aria-label^='Save current position']",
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
		{ [place]: ".vertical-tab-content .setting-group-search .search-input-clear-button" },
	);
/** Picks the first suggestion in a row's file field. */
const fileField = (id: string, page: string, name: string, place: string): ItemDef =>
	settingsItem(
		id,
		page,
		async (ctx) => {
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
			{ "relaunch-button-language-row-settings-general": row("Language", "button") },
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
				const r = await markRow(ctx, "Custom app icon");
				await ctx.js(
					"const d = require('electron').remote.dialog; window.__capDialog ??= d.showOpenDialog; window.__capDialogSync ??= d.showOpenDialogSync; const p = require('path').join(app.vault.adapter.basePath, 'Attachments/sample-image.png'); d.showOpenDialogSync = () => [p]; d.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); const b = document.querySelector(arg + ' button'); b.click(); await sleep(1200); d.showOpenDialog = window.__capDialog; d.showOpenDialogSync = window.__capDialogSync;",
					r,
				);
				await markRow(ctx, "Custom app icon");
			},
			{
				"relaunch-button-custom-app-icon-row-settings-appearance": {
					sel: '.setting-item[data-cap-row="Custom app icon"] button',
					text: "Relaunch",
				},
				"restore-default-icon-custom-app-icon-row-settings-appearance": row(
					"Custom app icon",
					".clickable-icon",
				),
			},
			{ note: "The file dialog is answered with a picture of the capture vault." },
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
				await ctx.js(
					"app.internalPlugins.getPluginById('command-palette').instance.options.pinned = ['app:open-settings', 'editor:toggle-bold']; app.setting.openTabById('hotkeys'); app.setting.openTabById('command-palette'); await sleep(700);",
				);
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
					"app.vault.setConfig('interfaceFontFamily', 'Inter,Arial'); app.vault.setConfig('textFontFamily', 'Arial'); await sleep(300);",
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
			},
			{ "clear-x-search-field-settings-appearance-font": "" },
		),
		settingsItem(
			"excluded",
			"file",
			async (ctx) => {
				await ctx.js("app.vault.setConfig('userIgnoreFilters', ['Migration/']); await sleep(300);");
				await press(ctx, await markRow(ctx, "Excluded files"));
				await ctx.sleep(900);
			},
			{ "remove-x-icon-on-an-excluded-folder-or-file-settings-files-and-links-excluded-files": "" },
		),
		settingsItem(
			"ribbon",
			"interface",
			async (ctx) => {
				await press(ctx, await markRow(ctx, "Ribbon menu configuration"));
				await ctx.sleep(900);
			},
			{ "remove-x-icon-on-a-ribbon-row-settings-interface-ribbon-menu-configuration": "" },
		),
		settingsItem(
			"spellcheck",
			"editor",
			async (ctx) => {
				await ctx.js(
					"app.vault.setConfig('spellcheck', true); app.vault.setConfig('spellcheckLanguages', ['en-US', 'de']); app.setting.openTabById('hotkeys'); app.setting.openTabById('editor'); await sleep(700);",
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
			dialogPlaces("clear-history-dialog", { "clear-button": "Clear", "cancel-button": "Cancel" }),
		),
		dialog(
			"log-in",
			async (ctx) => {
				await tab(ctx, "about");
				await press(ctx, `${await markRow(ctx, "Your account")} button`);
			},
			dialogPlaces("log-in-dialog", { "log-in-button": "Log in", "cancel-button": "Cancel" }),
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
				await press(ctx, `${await markRow(ctx, "Command line interface")} .checkbox-container`);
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
				...dialogPlaces("add-secret-dialog", { "save-button": "Save", "cancel-button": "Cancel" }),
				"show-or-hide-secret-icon-add-secret-dialog": { sel: ".extra-setting-button", in: "modal" },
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
				...dialogPlaces("edit-secret-dialog", { "save-button": "Save", "cancel-button": "Cancel" }),
				"show-or-hide-secret-icon-edit-secret-dialog": {
					sel: ".extra-setting-button",
					in: "modal",
				},
			},
		),
	],
	teardown: async (ctx) => {
		await ctx.js(
			"for (const k of ['interfaceFontFamily', 'textFontFamily']) app.vault.setConfig(k, ''); app.vault.setConfig('userIgnoreFilters', null); app.vault.setConfig('spellcheckLanguages', null); app.internalPlugins.getPluginById('command-palette').instance.options.pinned = []; localStorage.removeItem(app.appId + '-config'); localStorage.removeItem('language'); await sleep(200);",
		);
	},
};

export function buttonScenes(): Scene[] {
	return [panes, results, footerBacklinks, embeds, bases, dialogs, canvas, prompts, settings];
}
