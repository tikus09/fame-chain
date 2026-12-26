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

	it('matches the links list (each link marked land, sea or territory, listed once)', () => {
		expect(links.filter((l) => !['land', 'sea', 'territory'].includes(l.by))).toEqual([]);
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

	it('has every border from the rulebook’s territory table (4.5)', () => {
		// Each row of the table in docs/GAME_RULES.md 4.5: the country, the territory, and the
		// countries it gives a border with. Some of these were already land or sea links;
		// the rest are marked "territory".
		const TABLE: [owner: string, territory: string, borders: string[]][] = [
			['FRA', 'French Guiana', ['BRA', 'SUR']],
			['FRA', 'Saint Martin', ['NLD']],
			['FRA', 'Guadeloupe, Martinique', ['DMA', 'LCA', 'ATG']],
			['FRA', 'Réunion, Mayotte', ['MUS', 'COM', 'MDG']],
			['FRA', 'New Caledonia', ['VUT', 'AUS']],
			['FRA', 'Wallis and Futuna, French Polynesia', ['FJI', 'WSM', 'TON', 'TUV', 'KIR']],
			['FRA', 'Saint Pierre and Miquelon', ['CAN']],
			['ENG', 'Gibraltar', ['ESP']],
			['ENG', 'Falkland Islands', ['ARG']],
			['ENG', 'Caribbean territories', ['ATG', 'KNA', 'CUB', 'JAM', 'BHS', 'HTI']],
			['NLD', 'Sint Maarten', ['FRA']],
			['NLD', 'Aruba, Curaçao, Bonaire', ['VEN']],
			['USA', 'Alaska', ['CAN', 'RUS']],
			['USA', 'Puerto Rico, US Virgin Islands', ['DOM']],
			['USA', 'Guam, Northern Mariana Islands', ['FSM', 'PLW']],
			['USA', 'American Samoa', ['WSM']],
			['DNK', 'Greenland', ['CAN', 'ISL']],
			['DNK', 'Faroe Islands', ['SCT', 'ISL']],
			['RUS', 'Kaliningrad', ['POL', 'LTU']],
			['AZE', 'Nakhchivan', ['TUR']],
			['AGO', 'Cabinda', ['COG']],
			['ESP', 'Ceuta, Melilla', ['MAR']],
			['ESP', 'Canary Islands', ['MAR']],
			['AUS', 'Christmas Island', ['IDN']],
			['NZL', 'Tokelau', ['WSM']],
		];
		const missing = TABLE.flatMap(([owner, territory, borders]) =>
			borders
				.filter((b) => !neighbours[owner]?.includes(b) || !neighbours[b]?.includes(owner))
				.map((b) => `${owner} – ${b} (${territory})`),
		);
		expect(missing).toEqual([]);
		// Every code in the table is a real country.
		expect(TABLE.flatMap(([o, , bs]) => [o, ...bs]).filter((c) => !codes.has(c))).toEqual([]);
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
