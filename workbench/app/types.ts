// Shapes shared by the workbench's server and page.
import type { Page, Place, Type } from "./pages.ts";
import type { Shot } from "./where.ts";

/** The window size the capture was taken at: the picture's document is exactly this big. */
interface Windowed {
	window: [number, number];
}

export type TypeData = Type & Windowed;
export type PlaceData = Place & Windowed;
export type PageData = Omit<Page, "types" | "places"> & { types: TypeData[]; places: PlaceData[] };

export interface ViewerData {
	/** False until `bun run capture:extract-app-css` has run. */
	appCss: boolean;
	/** False until `bun run capture:extract-runtime-css` has run. */
	cmCss: boolean;
	/** Where live pictures are served: an address of their own, apart from the workbench's. */
	frameOrigin: string;
	pages: PageData[];
	/** The screenshot on hand for each place, by place id. */
	where: Record<string, Shot>;
	/**
	 * The height each row was measured to need, by page and then by what the row shows
	 * ("place/button/x", "type/button.cta"): rows keep it from the start, so nothing moves while
	 * elements are drawn.
	 */
	heights?: Record<string, Record<string, number>>;
	/** Page files that could not be used, each with the reason. */
	problems: string[];
}

/** One side as the page knows it: a name and the hash of its CSS, or why it cannot be shown. */
export type ResolvedSide = { label: string; sha256: string } | { error: string };

export type Which = "left" | "right";
