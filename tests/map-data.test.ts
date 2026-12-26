// Checks on the owner's map data. If one fails, the data has a mistake
// (or was changed by hand): fix the data, not the test.
import { describe, expect, it } from 'vitest';
import map from '../public/assets/map/countries.json';
import board from '../public/assets/map/board.json';

const codes = new Set(map.countries.map((c) => c.code));
const neighbours = map.neighbours as Record<string, string[]>;
const links = map.links as { a: string; b: string; by: string }[];

describe('countries.json', () => {
	it('has 200 countries with unique codes', () => {
		expect(map.countries).toHaveLength(200);
		expect(codes.size).toBe(200);
	});

	it('uses ISO alpha-3 style codes (three capital letters)', () => {
		const odd = [...codes].filter((code) => !/^[A-Z]{3}$/.test(code));
		expect(odd).toEqual([]);
	});

	it('gives every country a shape in board.json, and every shape a country', () => {
		const shapes = new Set(board.countries.map((c) => c.code));
		expect([...codes].filter((code) => !shapes.has(code))).toEqual([]);
		expect([...shapes].filter((code) => !codes.has(code))).toEqual([]);
		// One path per country, so all of its pieces (territories too) colour together.
		expect(board.countries).toHaveLength(codes.size);
		expect(board.countries.filter((c) => !c.d)).toEqual([]);
	});

	it('gives every country at least one neighbour', () => {
		const lonely = [...codes].filter((code) => !(neighbours[code]?.length > 0));
		expect(lonely).toEqual([]);
	});

	it('only lists neighbours that are real countries, and never the country itself', () => {
		expect(Object.keys(neighbours).filter((code) => !codes.has(code))).toEqual([]);
		const bad = Object.entries(neighbours).flatMap(([code, list]) =>
			list.filter((n) => !codes.has(n) || n === code).map((n) => `${code} -> ${n}`),
		);
		expect(bad).toEqual([]);
	});

	it('has two-way neighbours: if A borders B, B borders A', () => {
		const oneWay = Object.entries(neighbours).flatMap(([a, list]) =>
			list.filter((b) => !neighbours[b]?.includes(a)).map((b) => `${a} -> ${b}`),
		);
		expect(oneWay).toEqual([]);
	});

	it('matches the links list (each link marked land or sea, listed once)', () => {
		expect(links.filter((l) => l.by !== 'land' && l.by !== 'sea')).toEqual([]);
		const pairs = links.map((l) => [l.a, l.b].sort().join('-'));
		expect(pairs.length).toBe(new Set(pairs).size);

		const fromLinks: Record<string, Set<string>> = {};
		for (const { a, b } of links) {
			(fromLinks[a] ??= new Set()).add(b);
			(fromLinks[b] ??= new Set()).add(a);
		}
		const mismatched = [...codes].filter(
			(code) => [...(fromLinks[code] ?? [])].sort().join() !== [...(neighbours[code] ?? [])].sort().join(),
		);
		expect(mismatched).toEqual([]);
	});

	it('is one connected map: every country can be reached from every other', () => {
		const start = map.countries[0].code;
		const reached = new Set([start]);
		const queue = [start];
		while (queue.length > 0) {
			for (const next of neighbours[queue.shift()!] ?? []) {
				if (!reached.has(next)) {
					reached.add(next);
					queue.push(next);
				}
			}
		}
		expect([...codes].filter((code) => !reached.has(code))).toEqual([]);
	});
});
