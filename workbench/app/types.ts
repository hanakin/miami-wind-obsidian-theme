// Shapes shared by the workbench's server and page.
import type { Kind, Page, Placement } from "./pages.ts";

/** What the page needs to place a live picture before it has drawn. */
interface Sized {
	/** The window size the capture was taken at: the picture's document is exactly this big. */
	size: [number, number];
	/** Where the captured element sat in the live window: x, y, width, height. */
	box?: [number, number, number, number];
}

export type Variation = Placement & Sized;
export type KindData = Omit<Kind, "variations"> & Sized & { variations: Variation[] };
export type PageData = Omit<Page, "kinds"> & { kinds: KindData[] };

export interface ViewerData {
	/** False until `bun run capture:extract-app-css` has run. */
	appCss: boolean;
	/** False until `bun run capture:extract-runtime-css` has run. */
	cmCss: boolean;
	/** Where live pictures are served: an address of their own, apart from the workbench's. */
	frameOrigin: string;
	pages: PageData[];
	/** Page files that could not be used, each with the reason. */
	problems: string[];
}

/** One side as the page knows it: a name and the hash of its CSS, or why it cannot be shown. */
export type ResolvedSide = { label: string; sha256: string } | { error: string };

export type Which = "left" | "right";
