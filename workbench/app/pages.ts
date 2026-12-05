// The workbench's component pages: one per real kind of component (Buttons), not per selector
// or source file. A page has two parts:
//
//   types    the generic types of the component (a plain button, a main-action button, an icon
//            button), each shown live once, with the selector that styles the whole type and
//            the states it has, named as CSS names them;
//   places   every use of the component in Obsidian, one row each, in the order of the parts
//            of the app.
//
// The pages are data (pages/*.json), written from the Obsidian SME's inventory
// (import-inventory.ts). Every name in them is the inventory's; nothing here describes,
// compares or judges. Each entry names the capture its markup comes from, so what is drawn is
// Obsidian's own markup, never a hand-made copy.

/**
 * What a live picture draws: a capture, and the element in it. A place or type no capture shows
 * yet has none of this, and is listed without a live element.
 */
export interface Shown {
	/** The capture whose markup is drawn. */
	fixture?: string;
	/** The element in that capture, when it is not the capture's own target. */
	pick?: string;
	/** Which match of `pick` in the capture, counted from 0, when it is not the first. */
	match?: number;
	/**
	 * The inventory's own markup for a type no capture shows, drawn in place of the picked
	 * element: where a button of another type sits in a capture, this one is put instead.
	 */
	markup?: string;
}

/**
 * A state a type has, under the name CSS gives it: ":hover", ":disabled", ".is-active". The
 * page can hold it on the type's example. Exactly one of the three ways applies.
 */
export interface State {
	term: string;
	/** A pseudo-class, held with a mark the stylesheet answers to: "hover", "focus-visible". */
	hold?: string;
	/** A class Obsidian sets. */
	class?: string;
	/** An attribute Obsidian sets. */
	attr?: [name: string, value: string];
}

/** A generic type of the component: one example, and the selector for all of its kind. */
export interface Type extends Shown {
	/** "button.cta" */
	id: string;
	name: string;
	/** The selector that styles every element of this type. */
	selector: string;
	/** The place its example is: a real button of this kind, whose screen can be shown. */
	place?: string;
	states: State[];
}

/** Where a place is found in Obsidian, in the inventory's words. */
export interface Where {
	/** The view it is on. */
	view: string;
	/** How to get there, one step at a time, when that takes steps. */
	steps?: string[];
	/** Where it sits on screen, when the inventory says. */
	region?: string;
	/**
	 * For a place nothing can take a screenshot of: why, in a few words ("needs a Sync account").
	 * Shown in place of the picture.
	 */
	noPicture?: string;
}

/** Another place a selector also matches: enough to name it and show where it is. */
export interface Also {
	/** The place's id in the inventory: "button/dialog-cancel". */
	place: string;
	name: string;
	where: Where;
}

/** One use of the component in Obsidian: one row. */
export interface Place extends Shown {
	/** The place's id in the inventory: "button/dialog-cancel". Its screenshot is found by it. */
	id: string;
	/** The place's name for its row: short, the heading above says the rest. */
	name: string;
	/** Its full name, for where it stands alone (the screenshot view), when that differs. */
	title?: string;
	/** The selector that targets this place, to copy into the theme. Not shown, only copied. */
	selector: string;
	/** The part of Obsidian it is in: the section it is listed under. */
	area: string;
	/** The part of that part, when the inventory names one. */
	subarea?: string;
	/** True for a place that exists on phones and tablets only. */
	phone?: boolean;
	/** The element's size in the capture (width, height), to hold its room before it draws. */
	size?: [number, number];
	/** Other places the selector also matches, when it cannot be unique. */
	also?: Also[];
	/**
	 * Places it also matches only when Settings is open inside the main window (Settings >
	 * Interface, "Open settings in new window" turned off).
	 */
	alsoInMainWindow?: Also[];
	where: Where;
}

/**
 * A piece of another capture brought into a demo: the pinned tab of one capture, put among the
 * tabs of another, so one tab bar shows every kind of tab. Real markup, moved, never written.
 */
export interface Graft {
	/** The capture the piece comes from. */
	fixture?: string;
	/** Or the piece itself, as the inventory writes a kind of button no capture shows. */
	markup?: string;
	/** The piece, in that capture. Left out, it is the place or kind found there itself. */
	take?: string;
	/** What it is put at the end of, in the demo's own capture. */
	into: string;
	/**
	 * State classes it had in its own capture that it must not bring along ("is-active": there
	 * it was the open tab, and the demo already has one).
	 */
	plain?: string[];
}

/** One of a demo's places, and how its element is found in the demo. */
export interface Item {
	/** The place's id: "button/dialog-cancel". */
	place: string;
	/** The element's selector, and which match of it, counted from 0. */
	pick: string;
	match?: number;
	/** Found in this graft (counted from 0) before it is brought in, not in the demo's capture. */
	graft?: number;
	/**
	 * True for a place whose own capture is another one: here it is whatever its selector
	 * matches first inside the demo's container.
	 */
	first?: boolean;
}

/**
 * A part of Obsidian shown whole and live: the tab bar with its tabs, a dialog, a sidebar. Its
 * places are the buttons in it. A part may have more than one demo, when some of its buttons
 * only exist in another state (a "Relaunch" button that shows after a setting was changed).
 */
export interface Demo {
	id: string;
	/** The part of Obsidian, and the part of that part: the headings it is listed under. */
	area: string;
	subarea?: string;
	/** The capture it is drawn from. */
	fixture: string;
	/**
	 * What is shown, in that capture: the element's own bar or row. Where it matches several
	 * things (two rows of a Settings page), their common box is shown.
	 */
	container: string;
	/**
	 * Repeated things (the rows of a Settings page) to take out of the demo when they hold none
	 * of its places, so it stays small.
	 */
	trim?: string;
	grafts?: Graft[];
	/**
	 * How wide a piece of the container is shown, around its first item, when the container is a
	 * long bar and only the surroundings of one button are wanted.
	 */
	around?: number;
	/**
	 * Layout for the sample's own container, as CSS: its width, or what of it is left out. It
	 * makes a neat small sample of a kind (a button row on one line, a dialog's top corner) and
	 * never styles the button itself.
	 */
	style?: string;
	/** True when its items are the page's generic kinds (types), not places. */
	types?: boolean;
	items: Item[];
}

export interface Page {
	id: string;
	title: string;
	/** Where it is listed in the sidebar: "global", "markdown", "sections" or "components". */
	section: string;
	types: Type[];
	places: Place[];
	/** The parts of Obsidian shown whole, each with the places in it. */
	demos?: Demo[];
}

/** The demo a picture's address names on a page: ["demo", "top-bar-tab-bar-1"]. */
export function demo(pages: Page[], page: string, id: string): Demo | undefined {
	return pages.find((p) => p.id === page)?.demos?.find((d) => d.id === id);
}

/** What a picture's address names on a page: ["type", "button.cta"] or ["place", "button/x"]. */
export function shown(pages: Page[], page: string, kind: string, id: string): Shown | undefined {
	const found = pages.find((p) => p.id === page);
	// A demo is drawn from one capture too, which is all that is asked of it here.
	if (kind === "demo") return found?.demos?.find((d) => d.id === id);
	if (kind === "type") return found?.types.find((t) => t.id === id);
	if (kind === "place") return found?.places.find((p) => p.id === id);
	return undefined;
}

const text = (v: unknown): v is string => typeof v === "string" && v.length > 0;

/** Why a page's data cannot be used, or undefined when it can. `fixtures` are the known captures. */
export function problem(page: unknown, fixtures: Set<string>): string | undefined {
	const p = page as Partial<Page>;
	if (!text(p?.id) || !/^[a-z0-9][a-z0-9-]*$/.test(p.id) || !text(p.title) || !text(p.section)) {
		return "a page needs an id, a title and a section";
	}
	if (!Array.isArray(p.types) || !Array.isArray(p.places)) return `${p.id}: needs types and places`;
	const drawn = (at: string, x: Partial<Shown>): string | undefined => {
		if (x.fixture === undefined) return undefined;
		if (!text(x.fixture) || !fixtures.has(x.fixture))
			return `${at}: there is no capture "${x.fixture}"`;
		if (x.pick !== undefined && !text(x.pick)) return `${at}: pick must be a selector`;
		if (x.match !== undefined && !(Number.isInteger(x.match) && x.match >= 0)) {
			return `${at}: match must be a whole number`;
		}
		if (x.markup !== undefined && !text(x.markup)) return `${at}: markup must be HTML text`;
		return undefined;
	};
	for (const t of p.types as Partial<Type>[]) {
		const at = `${p.id}, type ${t?.id}`;
		if (!text(t?.id) || !text(t.name) || !text(t.selector) || !Array.isArray(t.states)) {
			return `${at}: needs an id, a name, a selector and states`;
		}
		for (const s of t.states) {
			const ways = [s?.hold, s?.class, s?.attr].filter((w) => w !== undefined).length;
			if (!text(s?.term) || ways !== 1)
				return `${at}: a state needs its CSS name and one way to hold it`;
		}
		const bad = drawn(at, t);
		if (bad) return bad;
	}
	const ids = new Set<string>();
	for (const x of p.places as Partial<Place>[]) {
		const at = `${p.id}, place ${x?.id}`;
		if (
			!text(x?.id) ||
			!/^[a-z0-9-]+\/[a-z0-9-]+$/.test(x.id) ||
			!text(x.name) ||
			!text(x.selector)
		) {
			return `${at}: needs an id like "button/dialog-cancel", a name and a selector`;
		}
		if (ids.has(x.id)) return `${at}: listed twice`;
		ids.add(x.id);
		if (!text(x.area)) return `${at}: needs the part of Obsidian it is in`;
		if (!text(x.where?.view)) return `${at}: where needs the view it is on`;
		for (const other of [...(x.also ?? []), ...(x.alsoInMainWindow ?? [])]) {
			if (!text(other?.place) || !text(other.name) || !text(other.where?.view)) {
				return `${at}: a place it also changes needs an id, a name and where it is`;
			}
		}
		const bad = drawn(at, x);
		if (bad) return bad;
	}
	for (const d of p.demos ?? []) {
		const at = `${p.id}, demo ${d?.id}`;
		if (!text(d?.id) || !/^[a-z0-9-]+$/.test(d.id) || !text(d.area) || !text(d.container)) {
			return `${at}: needs an id, the part of Obsidian it shows and its container`;
		}
		for (const capture of [d.fixture, ...(d.grafts ?? []).flatMap((g) => g?.fixture ?? [])]) {
			if (!text(capture) || !fixtures.has(capture))
				return `${at}: there is no capture "${capture}"`;
		}
		for (const g of d.grafts ?? []) {
			if (!text(g.into) || (!text(g.fixture) && !text(g.markup)))
				return `${at}: a graft needs where it comes from and where to put it`;
		}
		if (!Array.isArray(d.items) || d.items.length === 0) return `${at}: has no places`;
		const known = d.types ? new Set((p.types as Type[]).map((t) => t.id)) : ids;
		for (const item of d.items) {
			if (!known.has(item?.place) || !text(item.pick))
				return `${at}: "${item?.place}" is not known, or has no selector`;
		}
	}
	return undefined;
}
