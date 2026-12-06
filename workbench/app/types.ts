// Shapes shared by the workbench's server and page.
import type { Demo, Page, Place, Type } from "./pages.ts";
import type { Shot } from "./where.ts";

/** The window size the capture was taken at: the picture's document is exactly this big. */
interface Windowed {
	window: [number, number];
}

export type TypeData = Type & Windowed;
export type DemoData = Demo & Windowed;
export type PlaceData = Place & Windowed;
export type PageData = Omit<Page, "types" | "places" | "demos"> & {
	types: TypeData[];
	places: PlaceData[];
	demos?: DemoData[];
};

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
	/** The theme the right-hand picture of each place was shot under: "Miami Wind 1.2.2". */
	whereTheme: string;
	/**
	 * The size each demo was measured to need (width, height), by page and then by what it shows
	 * ("demo/top-bar-tab-bar-1"): it keeps that room from the start, so nothing moves while demos
	 * are drawn.
	 */
	heights?: Record<string, Record<string, [number, number]>>;
	/** The released theme's version and the one being worked on: "1.2.2", "2.0.0". */
	versions: { release: string; build: string };
	/** Page files that could not be used, each with the reason. */
	problems: string[];
}

/** One side as the page knows it: a name and the hash of its CSS, or why it cannot be shown. */
export type ResolvedSide = { label: string; sha256: string } | { error: string };

export type Which = "left" | "right";
