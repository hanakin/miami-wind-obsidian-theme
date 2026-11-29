// The workbench's component pages: one per real kind of component (Buttons), not per selector
// or source file. A page lists the kinds it covers; each kind is shown live at the top of its
// block, and under it every placement where Obsidian or the theme draws it differently.
//
// The pages are data (pages/*.json). Each entry names the capture its markup comes from, so the
// picture is Obsidian's own markup, never a hand-made copy.

/** Something Obsidian switches with a class or an attribute, offered as a switch on the page. */
export interface Toggle {
	label: string;
	class?: string;
	attr?: [name: string, value: string];
}

/** Where a placement is found in Obsidian, in plain words. */
export interface Where {
	/** The view it is on: "Settings", "A base". */
	view: string;
	/** How to get there, one step at a time, when that takes steps. */
	steps?: string[];
	/** Where it sits on screen: "top right of the note". */
	region: string;
}

/** One live picture: the capture it comes from and the element in it. */
export interface Placement {
	id: string;
	name: string;
	/** The smallest selector that targets exactly this placement, to copy into the theme. */
	selector: string;
	/** The capture whose markup is drawn. */
	fixture: string;
	/** The element in that capture, when it is not the capture's own target. */
	pick?: string;
	/** Which match of `pick` in the capture, counted from 0, when it is not the first. */
	match?: number;
	/** Placements that look alike share a group: they are shown as one look. */
	group?: string;
	/** The form of the component this is, when it is not the plain one: "CTA (main action)". */
	form?: string;
	/** Other placements the selector also changes, by name. */
	also?: string[];
	/**
	 * How it differs from the plain form in the theme as the inventory read it, naming the
	 * theme's variables: "text --cyan (base: --grey-0)". The page also says it live.
	 */
	differs?: string;
	where: Where;
}

/** A kind of component: its canonical form, its switches and its placements. */
export interface Kind extends Placement {
	/** One plain sentence: what this is. */
	what: string;
	toggles: Toggle[];
	variations: Placement[];
	/** Placements known but not shown, each with the reason, in plain words. */
	leftOut?: string[];
}

export interface Page {
	id: string;
	title: string;
	/** Where it is listed in the sidebar: "global", "markdown", "sections" or "components". */
	section: string;
	kinds: Kind[];
}

/** The placement a frame address names: a kind itself, or one of its variations. */
export function placement(
	pages: Page[],
	page: string,
	kind: string,
	variation?: string,
): Placement | undefined {
	const found = pages.find((p) => p.id === page)?.kinds.find((k) => k.id === kind);
	return variation ? found?.variations.find((v) => v.id === variation) : found;
}

const text = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const id = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9][a-z0-9-]*$/.test(v);

/** Why a page's data cannot be used, or undefined when it can. `fixtures` are the known captures. */
export function problem(page: unknown, fixtures: Set<string>): string | undefined {
	const p = page as Partial<Page>;
	if (!id(p?.id) || !text(p.title) || !text(p.section) || !Array.isArray(p.kinds)) {
		return "a page needs an id, a title, a section and kinds";
	}
	const check = (at: string, x: Partial<Placement>): string | undefined => {
		if (!id(x.id) || !text(x.name) || !text(x.selector) || !text(x.fixture)) {
			return `${at}: needs an id, a name, a selector and a fixture`;
		}
		if (!fixtures.has(x.fixture)) return `${at}: there is no capture "${x.fixture}"`;
		if (x.pick !== undefined && !text(x.pick)) return `${at}: pick must be a selector`;
		if (x.match !== undefined && !(Number.isInteger(x.match) && x.match >= 0)) {
			return `${at}: match must be a whole number`;
		}
		if (!text(x.where?.view) || !text(x.where?.region))
			return `${at}: where needs a view and a region`;
		return undefined;
	};
	for (const k of p.kinds as Partial<Kind>[]) {
		const at = `${p.id}/${k?.id}`;
		const bad =
			check(at, k ?? {}) ??
			(!text(k.what) || !Array.isArray(k.toggles) || !Array.isArray(k.variations)
				? `${at}: needs what, toggles and variations`
				: undefined) ??
			(k.toggles ?? [])
				.map((t) =>
					text(t?.label) && (text(t.class) || (Array.isArray(t.attr) && text(t.attr[0])))
						? undefined
						: `${at}: a toggle needs a label and a class or an attribute`,
				)
				.find(Boolean) ??
			(k.variations ?? []).map((v) => check(`${at}/${v?.id}`, v ?? {})).find(Boolean);
		if (bad) return bad;
	}
	return undefined;
}
