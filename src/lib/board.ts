// The hand-drawn board (public/assets/map/board.json) and the maths for
// zooming and panning it. Pure functions, no DOM, so they can be tested.
//
// A "view" is an SVG viewBox: [x, y, width, height] in board units
// (the drawing is 4096 units wide).

/** One country on the board. `d` holds all of its pieces (territories and exclaves too). */
export interface BoardCountry {
	/** Name, e.g. "France". */
	n: string;
	/** Code from countries.json, e.g. "FRA". */
	code: string;
	/** SVG path. */
	d: string;
}

/** A circled area on the map: clicking it zooms into its gold box. */
export interface BoardLens {
	d: string;
	/** The gold box it magnifies into: [x0, y0, x1, y1]. */
	box: [number, number, number, number];
}

export interface BoardData {
	W: number;
	H: number;
	/** Sea lines (sea routes), drawn as strokes. */
	sea: string;
	/** Dots inside the circles. */
	deco: string;
	/** Lines inside the circles. */
	decoL: string;
	/** The gold inset boxes. */
	frames: string[];
	lenses: BoardLens[];
	countries: BoardCountry[];
	/** The part of the drawing to show when fully zoomed out. */
	view: View;
}

export type View = [number, number, number, number];

/** How far you can zoom in: the view can get 14 times narrower than the whole map (as in the preview). */
export const MAX_ZOOM = 14;

/** Keeps a view inside the map, no wider than the map and no more zoomed-in than MAX_ZOOM. */
export function clampView(view: View, full: View): View {
	const w = Math.min(full[2], Math.max(full[2] / MAX_ZOOM, view[2]));
	const h = (w * full[3]) / full[2];
	const x = Math.min(full[0] + full[2] - w, Math.max(full[0], view[0]));
	const y = Math.min(full[1] + full[3] - h, Math.max(full[1], view[1]));
	return [x, y, w, h];
}

/**
 * Zooms by `factor` (below 1 zooms in, above 1 zooms out), keeping the board
 * point (x, y) at the same place on screen, like zooming at the mouse pointer.
 */
export function zoomView(view: View, full: View, factor: number, x: number, y: number): View {
	const w = Math.min(full[2], Math.max(full[2] / MAX_ZOOM, view[2] * factor));
	const k = w / view[2];
	return clampView([x - (x - view[0]) * k, y - (y - view[1]) * k, w, view[3] * k], full);
}

/** Moves the view so the board shifts by (dx, dy) screen pixels, on a board drawn `screenWidth` × `screenHeight` pixels. */
export function panView(start: View, full: View, dx: number, dy: number, screenWidth: number, screenHeight: number): View {
	return clampView(
		[start[0] - (dx / screenWidth) * start[2], start[1] - (dy / screenHeight) * start[3], start[2], start[3]],
		full,
	);
}

/**
 * A view that shows the box [x0, y0, x1, y1] in the middle, with `pad` times
 * its size around it (1.25 = a quarter extra), at least `minWidth` wide.
 */
export function fitView(full: View, box: [number, number, number, number], pad: number, minWidth = 0): View {
	const [x0, y0, x1, y1] = box;
	const ratio = full[3] / full[2];
	const w = Math.max(x1 - x0, (y1 - y0) / ratio, minWidth) * pad;
	return clampView([(x0 + x1) / 2 - w / 2, (y0 + y1) / 2 - (w * ratio) / 2, w, w * ratio], full);
}

/** Converts a point on screen to board units, for a board drawn inside `rect`. */
export function screenToBoard(
	view: View,
	rect: { left: number; top: number; width: number; height: number },
	clientX: number,
	clientY: number,
): [number, number] {
	return [view[0] + ((clientX - rect.left) / rect.width) * view[2], view[1] + ((clientY - rect.top) / rect.height) * view[3]];
}
