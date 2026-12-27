// 5.3 Empire Score with the real map data: starred countries and continents come
// from public/assets/map/countries.json ("starred", "continent").
import { describe, expect, it } from 'vitest';
import countryData from '../public/assets/map/countries.json';
import { CONFIG, CONTINENT_OF, STARRED_COUNTRIES, type Continent } from '../shared/config';
import { computeResult, createGame, DEFAULT_SETTINGS, empireScore, fameIncome, scoreBreakdown, type GameState, type MapData } from '../shared/engine';

const ALL = countryData.countries.map((c) => c.code);
const OCEANIA = ['AUS', 'FSM', 'FJI', 'KIR', 'MHL', 'NRU', 'NZL', 'PLW', 'PNG', 'WSM', 'SLB', 'TON', 'TUV', 'VUT'];
const membersOf = (continent: Continent) => ALL.filter((c) => CONTINENT_OF[c] === continent);

describe('5.3 the lists are read from countries.json', () => {
	it('every one of the 200 countries has a continent, and the starred list matches the file', () => {
		expect(ALL).toHaveLength(200);
		expect(Object.keys(CONTINENT_OF)).toHaveLength(200);
		for (const c of countryData.countries) {
			expect(CONTINENT_OF[c.code]).toBe(c.continent);
			expect(STARRED_COUNTRIES.includes(c.code)).toBe(c.starred);
		}
	});

	it('Oceania has the 14 countries', () => {
		expect(membersOf('oceania').sort()).toEqual([...OCEANIA].sort());
	});
});

describe('5.3 Empire Score', () => {
	it('Tuvalu and Liechtenstein are starred: 2 points each; France is 1', () => {
		expect(empireScore(['TUV'])).toBe(2);
		expect(empireScore(['LIE'])).toBe(2);
		expect(empireScore(['FRA'])).toBe(1);
		expect(empireScore(['FRA', 'TUV', 'LIE'])).toBe(5);
	});

	it('owning all 14 Oceania countries gives +2 on top of the country points', () => {
		const b = scoreBreakdown(OCEANIA);
		const starred = OCEANIA.filter((c) => STARRED_COUNTRIES.includes(c)).length;
		expect(b.countries).toBe(14);
		expect(b.starred).toBe(starred);
		expect(b.countryPoints).toBe(14 + starred);
		expect(b.continents).toEqual([{ continent: 'oceania', bonus: 2 }]);
		expect(b.total).toBe(14 + starred + 2);
		// One country short: no bonus.
		expect(scoreBreakdown(OCEANIA.slice(1)).continents).toEqual([]);
	});

	it('every continent gives its own bonus, and they add up', () => {
		for (const continent of Object.keys(CONFIG.continentBonus) as Continent[]) {
			const b = scoreBreakdown(membersOf(continent));
			expect(b.continents).toEqual([{ continent, bonus: CONFIG.continentBonus[continent] }]);
		}
		const world = scoreBreakdown(ALL);
		expect(world.continents.map((c) => c.continent).sort()).toEqual(Object.keys(CONFIG.continentBonus).sort());
		expect(world.total).toBe(200 + STARRED_COUNTRIES.length + 2 + 3 + 4 + 5 + 5 + 6);
	});

	it('9.2: a whole continent also adds to Fame income', () => {
		const map: MapData = { codes: ALL, neighbours: Object.fromEntries(ALL.map((c) => [c, []])) };
		const s = createGame([{ name: 'A', colour: '#1' }, { name: 'B', colour: '#2' }], DEFAULT_SETTINGS, { rng: () => 0, now: 0 }).state!;
		const owned: GameState = { ...s, owners: Object.fromEntries(OCEANIA.map((c) => [c, 'p1'])) };
		expect(fameIncome(owned, 'p1', map).continents).toBe(2);
	});

	it('the game result carries each player’s breakdown', () => {
		const map: MapData = { codes: ALL, neighbours: Object.fromEntries(ALL.map((c) => [c, []])) };
		const s = createGame([{ name: 'A', colour: '#1' }, { name: 'B', colour: '#2' }], DEFAULT_SETTINGS, { rng: () => 0, now: 0 }).state!;
		const owners = { ...Object.fromEntries(OCEANIA.map((c) => [c, 'p1'])), FRA: 'p2', DEU: 'p2' };
		const result = computeResult({ ...s, owners }, map);
		expect(result.winners).toEqual(['p1']);
		const p1 = result.standings.find((x) => x.player === 'p1')!;
		expect(p1.breakdown?.continents).toEqual([{ continent: 'oceania', bonus: 2 }]);
		expect(p1.score).toBe(p1.breakdown?.total);
	});
});
