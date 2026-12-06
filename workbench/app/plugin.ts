// The workbench's local server side, as a Vite plugin: the component pages' data, the two
// sides' themes, and the live pictures (Obsidian's own markup from the captures, drawn with
// Obsidian's CSS plus one side's theme). A change to a theme file a side points at redraws that
// side; nothing here checks or judges anything.
//
// Nothing here sets or reads a cookie. The page and the picture frames sit on two ports of one
// host, which keeps their DOM and storage apart but not host cookies, so no decision in this file
// may ever depend on one: requests are judged by their Origin, Host and content only.
import { randomUUID } from "node:crypto";
import {
	existsSync,
	readdirSync,
	readFileSync,
	realpathSync,
	statSync,
	unwatchFile,
	watch,
	watchFile,
} from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { resolve, sep } from "node:path";
import type { Plugin } from "vite";
import { type Addresses, addresses } from "./address.ts";
import { type Captured, readCaptures } from "./captures.ts";
import { frameCsp, frameDocument, replayCall, type Scene, sanitize } from "./frame.ts";
import { liveCss } from "./live-css.ts";
import { demo, type Page, problem, shown } from "./pages.ts";
import { parseChoice, resolveSide, type Side, sha256, versions } from "./sides.ts";
import type { ViewerData } from "./types.ts";
import { available, picture, themeOf } from "./where.ts";

const ROOT = new URL("../../", import.meta.url).pathname;
const APP = `${ROOT}capture/.app`;
const PAGES = `${import.meta.dirname}/pages`;
// The height each row was measured to need, per page (measure-heights.ts writes them).
const HEIGHTS = `${import.meta.dirname}/heights`;

const paths = {
	app: `${APP}/app.css`,
};

// Every side resolved so far, by the hash of its CSS. Pictures are drawn from these bytes,
// never from a path again.
const sheets = new Map<string, string>();
const MAX_SHEETS = 24;
function remember(side: Side): void {
	if (sheets.has(side.sha256)) return;
	sheets.set(side.sha256, side.css);
	for (const old of [...sheets.keys()].slice(0, Math.max(0, sheets.size - MAX_SHEETS))) {
		sheets.delete(old);
	}
}

/** The body of a small JSON request from the page. */
function body(req: IncomingMessage): Promise<unknown> {
	return new Promise((resolve, reject) => {
		let text = "";
		req.on("data", (chunk: Buffer) => {
			text += chunk;
			if (text.length > 10_000) reject(new Error("Request too large."));
		});
		req.on("end", () => {
			try {
				resolve(JSON.parse(text));
			} catch {
				reject(new Error("Not JSON."));
			}
		});
		req.on("error", reject);
	});
}

/** The component pages on disk, each checked against the captures; a broken one is left out. */
export function readPages(captures: Map<string, Captured>): { pages: Page[]; problems: string[] } {
	// Asked for with every picture and every stylesheet, and a page file is large: it is read
	// again only when a page file has changed.
	const files = existsSync(PAGES)
		? readdirSync(PAGES)
				.filter((f) => f.endsWith(".json"))
				.sort()
		: [];
	const stamp = files.map((f) => `${f}:${statSync(`${PAGES}/${f}`).mtimeMs}`).join("|");
	if (read?.stamp === stamp && read.captures === captures) return read;
	const pages: Page[] = [];
	const problems: string[] = [];
	const known = new Set(captures.keys());
	for (const file of files) {
		try {
			const page = JSON.parse(readFileSync(`${PAGES}/${file}`, "utf8")) as Page;
			const bad = problem(page, known);
			if (bad) problems.push(`${file}: ${bad}`);
			else pages.push(page);
		} catch (e) {
			problems.push(`${file}: ${e instanceof Error ? e.message : String(e)}`);
		}
	}
	read = { stamp, captures, pages, problems };
	return read;
}
let read:
	| { stamp: string; captures: Map<string, Captured>; pages: Page[]; problems: string[] }
	| undefined;

/** The page data: the component pages, each picture with its capture's window size and place. */
function data(captures: Map<string, Captured>, at: Addresses): ViewerData {
	const { pages, problems } = readPages(captures);
	// The window size each capture was taken at: a picture's document is exactly that big.
	const windowed = <T extends { fixture?: string }>(x: T) => ({
		...x,
		window: captures.get(x.fixture ?? "")?.viewport ?? ([1600, 1000] as [number, number]),
	});
	return {
		frameOrigin: at.frames,
		appCss: existsSync(paths.app),
		cmCss: existsSync(`${APP}/runtime`),
		problems,
		where: available(),
		whereTheme: themeOf(),
		versions: versions(ROOT),
		heights: Object.fromEntries(
			pages.flatMap((page) => {
				const file = `${HEIGHTS}/${page.id}.json`;
				return existsSync(file)
					? [[page.id, JSON.parse(readFileSync(file, "utf8")) as Record<string, [number, number]>]]
					: [];
			}),
		),
		pages: pages.map((page) => ({
			...page,
			types: page.types.map(windowed),
			places: page.places.map(windowed),
			demos: page.demos?.map(windowed),
		})),
	};
}

// --- Replay inputs: what capture's replay needs, built the way the compare tool builds them ----

const IMAGE_TYPES: Record<string, string> = {
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	gif: "image/gif",
	svg: "image/svg+xml",
	webp: "image/webp",
	avif: "image/avif",
	bmp: "image/bmp",
};

// Stylesheets made live (live-css.ts), kept by what they were made from.
const transformed = new Map<string, string>();
function liveSheet(name: string, text: () => string, touch: boolean): string {
	const key = `${name}:${touch}`;
	let css = transformed.get(key);
	if (css === undefined) {
		css = liveCss(text(), touch);
		transformed.set(key, css);
		for (const old of [...transformed.keys()].slice(0, Math.max(0, transformed.size - 200))) {
			transformed.delete(old);
		}
	}
	return css;
}

/** One stylesheet of a fixture's recorded list: the app's, the side's theme, or a runtime sheet. */
function styleFor(token: string, side: string, touch: boolean): string {
	if (token === "theme") return liveSheet(`theme:${side}`, () => sheets.get(side) ?? "", touch);
	if (token === "app") {
		const mtime = statSync(paths.app).mtimeMs;
		return liveSheet(`app:${mtime}`, () => readFileSync(paths.app, "utf8"), touch);
	}
	// Runtime sheets are named by a hash of their content.
	if (!/^[0-9a-f]+$/.test(token) || !existsSync(`${APP}/runtime/${token}.css`)) return "";
	return liveSheet(
		`runtime:${token}`,
		() => readFileSync(`${APP}/runtime/${token}.css`, "utf8"),
		touch,
	);
}

/** A fixture's stylesheets in their recorded order, with app asset URLs pointed at the workbench. */
function stylesheets(tokens: string[], side: string, touch: boolean, origin: string): string {
	return tokens
		.map((t) => styleFor(t, side, touch))
		.join("\n")
		.replaceAll('url("./public/', `url("${origin}/assets/public/`)
		.replaceAll('url("/lib/', `url("${origin}/assets/lib/`);
}

// The stylesheet each frame links, by the hash of its text: a frame can only ask for text the
// workbench itself put together.
const published = new Map<string, string>();
function publish(css: string): string {
	const hash = sha256(css);
	published.set(hash, css);
	for (const old of [...published.keys()].slice(0, Math.max(0, published.size - 400))) {
		published.delete(old);
	}
	return hash;
}

// A capture taken on a phone or tablet: the finger's rules apply (live-css.ts).
const touches = (fixture: Captured) =>
	fixture.id.startsWith("mobile.") || Boolean(fixture.surface?.startsWith("mobile"));
const tokensOf = (fixture: Captured) =>
	fixture.runtimeStyles ?? fixture.styles ?? ["app", "runtime", "theme"];
const HIDE_STANDINS =
	"[data-capture-placeholder], [data-capture-placeholder] * {visibility:hidden!important}";

/**
 * The stylesheets one capture links under one side's theme, in their recorded order, each
 * published: the hashes that name them. They are kept apart so that a theme edit changes one
 * small stylesheet, and Obsidian's own large one is not fetched and read again.
 */
function sheetsFor(fixture: Captured, side: string, origin: string): string[] {
	const touch = touches(fixture);
	return [
		...tokensOf(fixture).map((t) => stylesheets([t], side, touch, origin)),
		HIDE_STANDINS,
	].map(publish);
}

/** Everything capture's replay needs to draw one fixture with one side's theme. */
function replayInput(fixture: Captured, side: string, origin: string) {
	const touch = touches(fixture);
	const file = (name: string) => readFileSync(`${fixture.dir}/${name}`).toString("base64");
	const imageUrl = (name: string) =>
		`data:${IMAGE_TYPES[name.split(".").pop() ?? ""] ?? "image/png"};base64,${file(name)}`;
	// Images that inline styles point at (a Bases card cover) were saved with the capture: each
	// takes the place of its recorded address, as in the compare tool.
	// A tree saved as XML is read as XML by the replay when it says so on its first line; an
	// editor's frame file is XML without that line.
	const text = readFileSync(`${fixture.dir}/${fixture.file}`, "utf8");
	const source =
		fixture.file.endsWith(".xhtml") && !text.startsWith("<?xml")
			? `<?xml version="1.0" encoding="utf-8"?>\n${text}`
			: text;
	const html = Object.entries(fixture.styleImages ?? {})
		.reduce((text, [url, name]) => text.split(url).join(imageUrl(name)), source)
		.replaceAll('url("./public/', `url("${origin}/assets/public/`)
		.replaceAll('url("/lib/', `url("${origin}/assets/lib/`)
		.replaceAll('src="/lib/', `src="${origin}/assets/lib/`);
	// Each nested frame's own stylesheets, by the list recorded on it.
	const frames: Record<string, string> = {};
	for (const match of html.matchAll(/data-capture-frame-styles=(?:"|(?:&amp;)*&quot;)([^"&]*)/g)) {
		const key = match[1] ?? "";
		frames[key] = stylesheets(key.split(" ").filter(Boolean), side, touch, origin);
	}
	return {
		stylesheets: sheetsFor(fixture, side, origin),
		input: {
			html,
			sizes: (fixture.imageSizes ?? []).map((im) => ({
				index: im.index,
				width: im.width,
				height: im.height,
				// An image the capture saved is drawn as it was; others get a same-size stand-in.
				url: im.file ? imageUrl(im.file) : null,
			})),
			canvases: (fixture.canvasPixels ?? []).map((c) => ({
				index: c.index,
				frame: c.frame ?? null,
				b64: file(c.file),
			})),
			frames,
			trimSelector: fixture.trimSelector ?? null,
			// The side's own sizes and overflow show, as in the compare tool.
			options: { forceRecordedGeometry: false },
		},
	};
}

function send(res: ServerResponse, status: number, type: string, body: string | Uint8Array): void {
	res.statusCode = status;
	res.setHeader("Content-Type", type);
	res.setHeader("X-Content-Type-Options", "nosniff");
	res.end(body);
}

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

/**
 * Keeps a handler's own failures inside it: an address that cannot be read (a broken %-escape, a
 * malformed URL) answers 400, anything else 500. Nothing thrown here reaches the process.
 */
function guarded(handle: Handler): Handler {
	return (req, res) => {
		try {
			handle(req, res);
		} catch (e) {
			if (res.headersSent) return void res.end();
			const bad = e instanceof URIError || e instanceof TypeError;
			send(res, bad ? 400 : 500, "text/plain", bad ? "Bad request" : "Server error");
		}
	};
}

/**
 * Answers the picture frames' own address (the port after the workbench's, or the frames' public
 * origin when a proxy stands in front): a live picture's document, the stylesheet it links, and
 * Obsidian's own fonts and images. GET only, by the frames' own names only.
 *
 * A picture is asked for by side and by what it shows on a component page, never by a selector:
 *   /frame/<side hash>/<page>/type/<type id>
 *   /frame/<side hash>/<page>/place/<component>/<place>
 */
export function frameHandler(
	at: Addresses,
	captures: Map<string, Captured>,
	pages: () => Page[],
): Handler {
	const origin = at.frames;
	// Asked for by one of the frames' own two names only: the local one, or the public one.
	const hosts = [new URL(at.local.frames).host, new URL(at.frames).host];
	return guarded((req, res) => {
		if (!hosts.includes(req.headers.host ?? "") || req.method !== "GET") {
			return void send(res, 404, "text/plain", "Not found");
		}
		const url = new URL(req.url ?? "/", origin);
		const [, area, a, b, c, d, e] = url.pathname.split("/").map(decodeURIComponent);
		if (area === "frame" && a && sheets.has(a) && b && c === "demo" && d) {
			// A demo: a whole part of Obsidian, with the pieces of other captures brought into it.
			const found = demo(pages(), b, d);
			const fixture = found && captures.get(found.fixture);
			if (!found || !fixture) return void send(res, 404, "text/plain", "Not found");
			const nonce = randomUUID();
			const { stylesheets, input } = replayInput(fixture, a, origin);
			const scene: Scene = {
				container: found.container,
				trim: found.trim,
				around: found.around,
				style: found.style,
				items: found.items.map(({ place, ...how }) => ({ id: place, ...how })),
				grafts: (found.grafts ?? []).flatMap((g): Scene["grafts"] => {
					// A piece the inventory writes out itself, where no capture shows that kind.
					if (g.markup) {
						return [{ html: sanitize(g.markup), xml: false, take: g.take, into: g.into }];
					}
					const from = captures.get(g.fixture ?? "");
					if (!from) return [];
					return [
						{
							html: sanitize(readFileSync(`${from.dir}/${from.file}`, "utf8")),
							xml: from.file.endsWith(".xhtml"),
							take: g.take,
							into: g.into,
							plain: g.plain,
						},
					];
				}),
			};
			replayCall(input)
				.then((call) => {
					res.setHeader("Content-Security-Policy", frameCsp(origin, at.page, nonce));
					res.setHeader("Cache-Control", "no-store");
					send(
						res,
						200,
						"text/html; charset=utf-8",
						frameDocument({
							call,
							stylesheets: stylesheets.map((hash) => `${origin}/css/replay/${hash}.css`),
							pick: null,
							page: at.page,
							scene,
							nonce,
							quirks: Boolean(fixture.quirks),
						}),
					);
				})
				.catch((e) => send(res, 500, "text/plain", String(e)));
			return;
		}
		if (area === "frame" && a && sheets.has(a) && b && c && d) {
			const place = shown(pages(), b, c, e ? `${d}/${e}` : d);
			const fixture = place && captures.get(place.fixture ?? "");
			if (!place || !fixture) return void send(res, 404, "text/plain", "Not found");
			const nonce = randomUUID();
			const { stylesheets, input } = replayInput(fixture, a, origin);
			replayCall(input)
				.then((call) => {
					res.setHeader("Content-Security-Policy", frameCsp(origin, at.page, nonce));
					res.setHeader("Cache-Control", "no-store");
					send(
						res,
						200,
						"text/html; charset=utf-8",
						frameDocument({
							call,
							stylesheets: stylesheets.map((hash) => `${origin}/css/replay/${hash}.css`),
							pick: place.pick ?? null,
							page: at.page,
							match: place.match,
							markup: place.markup,
							nonce,
							quirks: Boolean(fixture.quirks),
						}),
					);
				})
				.catch((e) => send(res, 500, "text/plain", String(e)));
			return;
		}
		if (area === "css" && a === "replay" && b) {
			// A frame's stylesheet, named by the hash of its text: only text the workbench built.
			const css = published.get(b.replace(/\.css$/, ""));
			if (css === undefined) return void send(res, 404, "text/plain", "Not found");
			res.setHeader("Cache-Control", "max-age=31536000, immutable");
			return send(res, 200, "text/css; charset=utf-8", css);
		}
		if (url.pathname.startsWith("/assets/")) {
			// The app's own fonts and images, from the files extracted beside app.css. The real
			// path must be a file inside that folder.
			const root = `${APP}/assets`;
			const path = resolve(root, decodeURIComponent(url.pathname.slice("/assets/".length)));
			if (!existsSync(path)) return void send(res, 404, "text/plain", "Not found");
			const real = realpathSync(path);
			if (!real.startsWith(realpathSync(root) + sep) || !statSync(real).isFile()) {
				return void send(res, 404, "text/plain", "Not found");
			}
			// Frames are sandboxed (origin "null"), and fonts are fetched with CORS.
			res.setHeader("Access-Control-Allow-Origin", "null");
			res.setHeader("Cache-Control", "max-age=31536000, immutable");
			const type =
				{ svg: "image/svg+xml", woff2: "font/woff2", ttf: "font/ttf", png: "image/png" }[
					real.split(".").pop() ?? ""
				] ?? "application/octet-stream";
			return send(res, 200, type, readFileSync(real));
		}
		send(res, 404, "text/plain", "Not found");
	});
}

export function viewer(): Plugin {
	return {
		name: "miami-wind-workbench",
		configureServer(server) {
			const captures = readCaptures(ROOT);
			// Everything watched here is let go when this server closes (Vite restarts itself when the
			// plugin's files change), so no old watcher keeps talking to a closed server.
			const watching = new Map<string, () => void>();
			const watchPath = (path: string, changed: () => void) => {
				watching.set(path, changed);
				// Polled, not notified: theme folders on the NAS send no change notices.
				watchFile(path, { interval: 100 }, changed);
			};
			watchPath(paths.app, () => server.ws.send({ type: "full-reload" }));
			// The component pages are data files: a change shows at once.
			let pending: ReturnType<typeof setTimeout> | undefined;
			const pageFiles = watch(PAGES, () => {
				clearTimeout(pending);
				pending = setTimeout(() => server.ws.send({ type: "full-reload" }), 300);
			});
			// Theme files a side points at. A change tells the page to redraw that side, no reload.
			const watchSide = (path: string | undefined) => {
				if (!path || watching.has(path)) return;
				watchPath(path, () => server.ws.send({ type: "custom", event: "mw:side-changed" }));
			};
			// Requests that act on the machine must come from the workbench's own page: its origin as
			// the browser sees it, or its local one. Nothing else, whatever Host the request names.
			const at = addresses();
			const fromPage = (req: IncomingMessage) =>
				req.method === "POST" &&
				[at.page, at.local.page].includes(req.headers.origin ?? "") &&
				(req.headers["content-type"] ?? "").startsWith("application/json");

			// Picture frames live at an address of their own: the next port. They never share the
			// workbench's origin, so nothing in a frame can read the workbench or call its API, while
			// the replay can still reach the frames nested inside its own document.
			const frames = createServer(frameHandler(at, captures, () => readPages(captures).pages));
			// Vite restarts itself when this plugin's files change: the frame server it had must be
			// gone before the new one takes the port, so wait for the old one and retry if needed.
			const held = globalThis as { mwFrames?: ReturnType<typeof createServer> };
			const previous = held.mwFrames;
			held.mwFrames = frames;
			let tries = 0;
			frames.on("error", (e: NodeJS.ErrnoException) => {
				if (e.code !== "EADDRINUSE" || ++tries > 20) throw e;
				setTimeout(() => frames.listen(at.port + 1, "127.0.0.1"), 250);
			});
			const listen = () => frames.listen(at.port + 1, "127.0.0.1");
			if (previous?.listening) previous.close(listen);
			else listen();
			server.httpServer?.on("close", () => {
				frames.close();
				pageFiles.close();
				clearTimeout(pending);
				for (const [path, changed] of watching) unwatchFile(path, changed);
			});

			const api: Handler = (req, res) => {
				const url = new URL(req.url ?? "/", "http://viewer");
				const [, area] = url.pathname.split("/").map(decodeURIComponent);
				if (url.pathname === "/api/sides") {
					// Resolve what each side points at. The page gets a label and a hash, never the text.
					if (!fromPage(req)) return send(res, 403, "text/plain", "Forbidden");
					body(req)
						.then((sent) => {
							const out: Record<string, unknown> = {};
							for (const which of ["left", "right"] as const) {
								try {
									const side = resolveSide(
										ROOT,
										parseChoice((sent as Record<string, unknown>)[which]),
									);
									remember(side);
									watchSide(side.watch);
									out[which] = { label: side.label, sha256: side.sha256 };
								} catch (e) {
									out[which] = { error: e instanceof Error ? e.message : String(e) };
								}
							}
							send(res, 200, "application/json", JSON.stringify(out));
						})
						.catch(() => send(res, 400, "text/plain", "Bad request"));
					return;
				}
				const shot = /^\/where\/([\w.-]+\.png)$/.exec(url.pathname);
				if (shot) {
					// A screenshot of a place, by file name: only a picture the index names.
					const png = picture(shot[1] ?? "");
					if (!png) return send(res, 404, "text/plain", "Not found");
					res.setHeader("Cache-Control", "max-age=300");
					return send(res, 200, "image/png", png);
				}
				if (url.pathname === "/api/sheet") {
					// After a theme edit: the stylesheet one picture should link now, so the picture
					// can take it without being drawn again from nothing.
					const q = url.searchParams;
					const side = q.get("side") ?? "";
					const place = shown(
						readPages(captures).pages,
						q.get("page") ?? "",
						q.get("kind") ?? "",
						q.get("id") ?? "",
					);
					const fixture = place && captures.get(place.fixture ?? "");
					if (!fixture || !sheets.has(side)) return send(res, 404, "text/plain", "Not found");
					return send(
						res,
						200,
						"application/json",
						JSON.stringify({
							hrefs: sheetsFor(fixture, side, at.frames).map(
								(hash) => `${at.frames}/css/replay/${hash}.css`,
							),
						}),
					);
				}
				if (url.pathname === "/api/data") {
					return send(res, 200, "application/json", JSON.stringify(data(captures, at)));
				}
				if (["api", "frame", "css", "assets", "where"].includes(area ?? "")) {
					return send(res, 404, "text/plain", "Not found");
				}
				passed.add(req);
			};
			// A request the workbench does not answer itself goes on to Vite.
			const passed = new WeakSet<IncomingMessage>();
			const safeApi = guarded(api);
			server.middlewares.use((req, res, next) => {
				safeApi(req, res);
				if (passed.has(req)) next();
			});
		},
	};
}
