import { describe, expect, it } from 'vitest';
import map from '../public/assets/map/countries.json';

const codes = new Set(map.countries.map((c) => c.code));
const neighbours = map.neighbours as Record<string, string[]>;

describe('countries.json', () => {
	it('has 200 countries with unique codes', () => {
		expect(map.countries).toHaveLength(200);
		expect(codes.size).toBe(200);
	});

	it('gives every country at least one neighbour', () => {
		const lonely = [...codes].filter((code) => !(neighbours[code]?.length > 0));
		expect(lonely).toEqual([]);
	});

	it('only lists neighbours that are real countries', () => {
		const unknown = Object.entries(neighbours).flatMap(([code, list]) =>
			list.filter((n) => !codes.has(n)).map((n) => `${code} -> ${n}`),
		);
		expect(unknown).toEqual([]);
	});
});
