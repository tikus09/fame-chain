import { describe, expect, it } from 'vitest';
import { clampView, fitView, MAX_ZOOM, panView, screenToBoard, zoomView, type View } from '../src/lib/board';
import board from '../public/assets/map/board.json';

// The real board's starting view: [0, 319, 4096, 2110].
const full = board.view as View;
const ratio = full[3] / full[2];

const expectClose = (actual: View, expected: View) =>
	actual.forEach((value, i) => expect(value).toBeCloseTo(expected[i], 6));

describe('clampView', () => {
	it('leaves the whole map as it is', () => {
		expect(clampView(full, full)).toEqual(full);
	});

	it('never zooms out wider than the map, or further in than MAX_ZOOM', () => {
		expect(clampView([0, 0, 99999, 1], full)[2]).toBe(full[2]);
		expect(clampView([100, 500, 1, 1], full)[2]).toBe(full[2] / MAX_ZOOM);
	});

	it('keeps the map’s shape and stays inside it', () => {
		const [x, y, w, h] = clampView([-500, 9999, 1000, 1], full);
		expect(h).toBeCloseTo(w * ratio);
		expect(x).toBe(full[0]);
		expect(y + h).toBeCloseTo(full[1] + full[3]);
	});
});

describe('zoomView', () => {
	it('keeps the point under the mouse in the same place', () => {
		const point: [number, number] = [1500, 1200];
		const before = full;
		const after = zoomView(before, full, 0.5, ...point);
		// The point's position as a fraction of the view is the same before and after.
		expect((point[0] - after[0]) / after[2]).toBeCloseTo((point[0] - before[0]) / before[2]);
		expect((point[1] - after[1]) / after[3]).toBeCloseTo((point[1] - before[1]) / before[3]);
		expect(after[2]).toBeCloseTo(full[2] / 2);
	});

	it('zooming in then out by the same amount comes back', () => {
		const zoomedIn = zoomView(full, full, 1 / 1.5, 2000, 1300);
		expectClose(zoomView(zoomedIn, full, 1.5, 2000, 1300), full);
	});

	it('stops at the zoom limits', () => {
		let view = full;
		for (let i = 0; i < 50; i++) view = zoomView(view, full, 1 / 1.2, 2000, 1300);
		expect(view[2]).toBeCloseTo(full[2] / MAX_ZOOM);
		for (let i = 0; i < 50; i++) view = zoomView(view, full, 1.2, 2000, 1300);
		expectClose(view, full);
	});
});

describe('panView', () => {
	it('moves the map with the pointer, in board units', () => {
		const start = zoomView(full, full, 0.5, 2000, 1300); // half the map's width
		// Dragging 100 px right on a 1000 px wide board moves the view 10% of its width left.
		const moved = panView(start, full, 100, 0, 1000, 500);
		expect(moved[0]).toBeCloseTo(start[0] - start[2] * 0.1);
		expect(moved[1]).toBeCloseTo(start[1]);
	});

	it('can’t drag the map off screen', () => {
		expectClose(panView(full, full, 5000, 5000, 1000, 500), full);
	});
});

describe('fitView', () => {
	it('centres a gold box with some room around it (clicking a circle)', () => {
		for (const lens of board.lenses) {
			const box = lens.box as [number, number, number, number];
			const [x, y, w, h] = fitView(full, box, 1.25);
			expect(x).toBeLessThanOrEqual(box[0]);
			expect(y).toBeLessThanOrEqual(box[1]);
			expect(x + w).toBeGreaterThanOrEqual(box[2]);
			expect(y + h).toBeGreaterThanOrEqual(box[3]);
			expect(w).toBeLessThan(full[2]); // it really zooms in
		}
	});

	it('zooms out enough for tiny countries (minimum width)', () => {
		const view = fitView(full, [2000, 1300, 2001, 1301], 1.8, full[2] / 12);
		expect(view[2]).toBeCloseTo((full[2] / 12) * 1.8);
	});
});

describe('screenToBoard', () => {
	it('turns a screen point into board units', () => {
		const rect = { left: 10, top: 20, width: 1000, height: 1000 * ratio };
		expect(screenToBoard(full, rect, 10, 20)).toEqual([full[0], full[1]]);
		const [x, y] = screenToBoard(full, rect, 510, 20 + rect.height / 2);
		expect(x).toBeCloseTo(full[0] + full[2] / 2);
		expect(y).toBeCloseTo(full[1] + full[3] / 2);
	});
});
