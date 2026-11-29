// Turns the Obsidian SME's component inventory into the workbench's component pages.
//
//   bun run workbench:pages [path to workbench-components.json] [--all]
//
// The inventory lists each component's forms, its states, and every placement with the selector
// to copy, the way there, and the capture that shows it. A page here groups the placements that
// look alike, so ninety placements read as a handful of looks. Run it again when the inventory
// grows, then `bun run workbench:where` for the new pictures.
import { readFileSync, writeFileSync } from "node:fs";
import type { Kind, Page, Placement, Toggle } from "./pages.ts";

const args = process.argv.slice(2);
// Only the pages listed below are written. --all also writes a page for every other component
// in the inventory: for when a design has been agreed and is rolled out to everything.
const ALL = args.includes("--all");
const SOURCE =
	args.find((a) => !a.startsWith("--")) ??
	`${process.env.HOME}/Holocron/Other/Obsidian/LLM/wiki/Obsidian SME Knowledge/workbench-components.json`;
const ROOT = new URL("../../", import.meta.url).pathname;

// Which components share a page, and where the page sits in the sidebar. With --all, a
// component not listed here gets a page of its own under Global.
const PAGES: { id: string; title: string; section: string; components: string[] }[] = [
	{
		id: "buttons",
		title: "Buttons",
		section: "global",
		components: ["button", "text-icon-button"],
	},
	{ id: "icon-buttons", title: "Icon buttons", section: "global", components: ["icon-button"] },
];
// One plain sentence per component: what it is.
const WHAT: Record<string, string> = {
	button: "A word or two on a raised surface.",
	"text-icon-button": "An icon and a word, with no surface until you point at it.",
	"icon-button": "An icon you can press, with no word beside it.",
};

interface Variation {
	id: string;
	name: string;
	selector: string;
	view: string;
	steps?: string[];
	region: string;
	form?: string | null;
	platform?: string | null;
	differs?: Record<string, unknown>;
	whatDiffers?: string;
	sharesElementsWith?: string[];
	example?: { fixture?: string | null; match?: number | null } | null;
}
interface Component {
	id: string;
	name: string;
	base: string;
	forms: { id: string; name: string }[];
	stateModel: { state: string; kind: string; selector: string }[];
	variations: Variation[];
}

const inventory = JSON.parse(readFileSync(SOURCE, "utf8")) as { components: Component[] };
const captures = new Set(
	(
		JSON.parse(readFileSync(`${ROOT}capture/fixtures.json`, "utf8")) as {
			fixtures: { id: string }[];
		}
	).fixtures.map((f) => f.id),
);
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** A state Obsidian sets with a class or an attribute, as a switch: read from its selector. */
function toggle(base: string, state: { state: string; selector: string }): Toggle | undefined {
	const first = (state.selector.split(",")[0] ?? "").trim();
	const attr = /\[([\w-]+)(?:=['"]?([^'"\]]*)['"]?)?\]/.exec(first);
	if (attr) return { label: sentence(state.state), attr: [attr[1] ?? "", attr[2] ?? ""] };
	const own = new Set([...base.matchAll(/\.([\w-]+)/g)].map((m) => m[1]));
	// The class on the element itself: the first compound, before anything inside it is named.
	const compound = first.split(/[\s>+~]/)[0] ?? "";
	const added = [...compound.matchAll(/\.([\w-]+)/g)].map((m) => m[1]).filter((c) => !own.has(c));
	const last = added.at(-1);
	return last ? { label: sentence(state.state), class: last } : undefined;
}

function kind(c: Component): Kind {
	const phone = (v: Variation) =>
		v.platform === "mobile" || (v.example?.fixture ?? "").startsWith("mobile.");
	const captured = (v: Variation) => captures.has(v.example?.fixture ?? "");
	const shown = c.variations.filter((v) => captured(v) && !phone(v));
	const names = new Map(c.variations.map((v) => [v.id, v.name]));
	const forms = new Map(c.forms.map((f) => [f.id, f.name]));
	const baseForm = c.forms[0]?.id;
	// Placements that look alike sit together: the same form, differing from it the same way.
	const looks = new Map<string, string>();
	const group = (v: Variation) => {
		const { cursor: _, ...differs } = v.differs ?? {};
		const key = JSON.stringify([v.form, Object.entries(differs).sort()]);
		if (!looks.has(key)) looks.set(key, `look-${looks.size + 1}`);
		return looks.get(key) as string;
	};
	const place = (v: Variation): Placement => ({
		id: v.id,
		name: v.name,
		selector: v.selector,
		fixture: v.example?.fixture ?? "",
		pick: v.selector,
		...(v.example?.match ? { match: v.example.match } : {}),
		group: group(v),
		...(v.form && v.form !== baseForm && forms.has(v.form) ? { form: forms.get(v.form) } : {}),
		// Said only when there is something to say; the names are variables, shown without backticks.
		...(v.whatDiffers && !/^Looks the same/.test(v.whatDiffers)
			? { differs: v.whatDiffers.replaceAll("`", "") }
			: {}),
		...((v.sharesElementsWith ?? []).length > 0
			? { also: (v.sharesElementsWith ?? []).flatMap((id) => names.get(id) ?? []) }
			: {}),
		where: {
			view: v.view,
			...((v.steps ?? []).length > 0 ? { steps: v.steps } : {}),
			region: v.region,
		},
	});
	const canonical = shown.find((v) => v.form === baseForm) ?? shown[0];
	if (!canonical) throw new Error(`${c.id}: no placement of it is in a desktop capture.`);
	const first = place(canonical);
	return {
		id: c.id,
		name: c.name,
		what: WHAT[c.id] ?? "",
		selector: c.base,
		fixture: first.fixture,
		pick: first.pick,
		...(first.match ? { match: first.match } : {}),
		where: first.where,
		toggles: c.stateModel
			.filter((s) => s.kind !== "pseudo-class" && !/phone/.test(s.state))
			.flatMap((s) => toggle(c.base, s) ?? []),
		variations: shown.map(place),
		leftOut: [
			...c.variations.filter((v) => !captured(v)).map((v) => `${v.name} (not in any capture)`),
			...c.variations
				.filter((v) => captured(v) && phone(v))
				.map((v) => `${v.name} (phone and tablet)`),
		],
	};
}

const byId = new Map(inventory.components.map((c) => [c.id, c]));
const listed = new Set(PAGES.flatMap((p) => p.components));
const pages = [
	...PAGES,
	...inventory.components
		.filter((c) => ALL && !listed.has(c.id))
		.map((c) => ({ id: c.id, title: c.name, section: "global", components: [c.id] })),
];
for (const p of pages) {
	const page: Page = {
		id: p.id,
		title: p.title,
		section: p.section,
		kinds: p.components.flatMap((id) => {
			const c = byId.get(id);
			return c ? [kind(c)] : [];
		}),
	};
	if (page.kinds.length === 0) continue;
	writeFileSync(
		`${import.meta.dirname}/pages/${p.id}.json`,
		`${JSON.stringify(page, null, "\t")}\n`,
	);
	const places = page.kinds.reduce((n, k) => n + k.variations.length, 0);
	const looks = page.kinds.reduce((n, k) => n + new Set(k.variations.map((v) => v.group)).size, 0);
	console.log(`${p.id}: ${page.kinds.length} kinds, ${places} placements in ${looks} looks.`);
}
const waiting = inventory.components.filter((c) => !listed.has(c.id)).length;
if (!ALL && waiting > 0)
	console.log(`${waiting} more components are in the inventory, not written (--all).`);
