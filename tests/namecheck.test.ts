// The automatic name check (rulebook section 3) on saved Wikidata examples.
// No internet needed: tests/fixtures/wikidata-cache.json holds real answers recorded by
// tests/live/record-wikidata.test.ts, and the network is switched off here.
import { describe, expect, it } from 'vitest';
import map from '../public/assets/map/countries.json';
import saved from './fixtures/wikidata-cache.json';
import { judge, personFacts, type PersonFacts, type Verdict } from '../shared/wikidata';
import { memoryCache, searchPeople, wikidataSource } from '../src/server/wikimedia';
import type { Category } from '../shared/config';

const codes = new Set(map.countries.map((c) => c.code));
const names = Object.fromEntries(map.countries.map((c) => [c.code, c.name]));

const offline = (() => {
	throw new Error('The tests must not use the internet');
}) as unknown as typeof fetch;

function source() {
	const cache = memoryCache(saved as Record<string, string>);
	return { cache, source: wikidataSource(cache, { fetch: offline }) };
}

const PEOPLE: Record<string, string> = {
	messi: 'Q615',
	bale: 'Q184586',
	mercury: 'Q15869',
	sherlock: 'Q4653',
	curie: 'Q7186',
	yashin: 'Q167828',
	mcilroy: 'Q380613',
	connery: 'Q4573',
	beckham: 'Q10520',
	tesla: 'Q9036',
	ataturk: 'Q5152',
	zatopek: 'Q52589',
	swift: 'Q26876',
	potter: 'Q3244512',
	napoleon: 'Q517',
	pikachu: 'Q9351',
	spiderman: 'Q79037',
	aang: 'Q1640011',
};

async function facts(who: keyof typeof PEOPLE): Promise<PersonFacts> {
	return personFacts(PEOPLE[who], source().source, codes);
}
async function check(who: keyof typeof PEOPLE, country: string, category: Category): Promise<Verdict> {
	return judge(await facts(who), country, category, names);
}
const accepted = (v: Verdict) => v.decided && v.accepted;
const rejected = (v: Verdict) => v.decided && !v.accepted;

// ---------- Search ----------

describe('search: the player types a name and picks the right person', () => {
	it('"Messi" finds Lionel Messi first, with a photo and description', async () => {
		const { cache, source: s } = source();
		const people = await searchPeople('Messi', cache, s, { fetch: offline });
		expect(people[0]).toMatchObject({ id: 'Q615', label: 'Lionel Messi' });
		expect(people[0].image).toMatch(/^https:\/\/[a-z]+\.wikimedia\.org\//);
		expect(people[0].description).toMatch(/footballer/);
		expect(people.length).toBeLessThanOrEqual(5);
	});

	it('only offers people: no films, rivalries, lists or clubs', async () => {
		const { cache, source: s } = source();
		const people = await searchPeople('Messi', cache, s, { fetch: offline });
		expect(people.map((p) => p.label)).not.toContain('Messi–Ronaldo rivalry');
		const bale = await searchPeople('Gareth Bale', cache, s, { fetch: offline });
		expect(bale[0].label).toBe('Gareth Bale');
		expect(bale.map((p) => p.label)).not.toContain('Real Madrid CF');
	});

	it('finds fictional characters too ("Harry Potter" finds the character, not the films)', async () => {
		const { cache, source: s } = source();
		const people = await searchPeople('Harry Potter', cache, s, { fetch: offline });
		expect(people.map((p) => p.id)).toContain('Q3244512');
	});
});

// ---------- Nationality ----------

describe('nationality (3.5): citizenship, birthplace, representing a country', () => {
	it('several citizenships fit all of them (3.2): Messi is Argentine, Spanish and Italian', async () => {
		for (const country of ['ARG', 'ESP', 'ITA']) expect(accepted(await check('messi', country, 'athletes')), country).toBe(true);
	});

	it('a wrong country is rejected with the countries Wikidata gives', async () => {
		const v = await check('messi', 'BRA', 'athletes');
		expect(rejected(v)).toBe(true);
		expect(v.reason).toMatch(/^Not from Brazil \(citizenship: .*Argentina/);
	});

	it('the result reads like "Lionel Messi: Argentina, association football player"', async () => {
		const v = await check('messi', 'ARG', 'athletes');
		expect(v).toEqual({ decided: true, accepted: true, reason: 'Lionel Messi: Argentina, association football player' });
	});
});

describe('old countries map to today’s', () => {
	it('Soviet Union → the country they were born in (Lev Yashin, born in Russia)', async () => {
		expect(accepted(await check('yashin', 'RUS', 'athletes'))).toBe(true);
		expect(rejected(await check('yashin', 'UKR', 'athletes'))).toBe(true);
		const f = await facts('yashin');
		expect(f.citizenships.find((c) => c.qid === 'Q15180')).toMatchObject({ label: 'Soviet Union', codes: ['RUS'] });
	});

	it('Russian Empire → Poland for Marie Curie (born in Warsaw), plus France', async () => {
		expect(accepted(await check('curie', 'POL', 'history-science'))).toBe(true);
		expect(accepted(await check('curie', 'FRA', 'history-science'))).toBe(true);
		expect(rejected(await check('curie', 'RUS', 'history-science'))).toBe(true);
	});

	it('Czechoslovakia → Czechia for Emil Zátopek', async () => {
		expect(accepted(await check('zatopek', 'CZE', 'athletes'))).toBe(true);
		expect(rejected(await check('zatopek', 'SVK', 'athletes'))).toBe(true);
	});

	it('Ottoman Empire: Atatürk counts for Turkey, and for Greece where he was born', async () => {
		expect(accepted(await check('ataturk', 'TUR', 'history-science'))).toBe(true);
		expect(accepted(await check('ataturk', 'GRC', 'history-science'))).toBe(true);
	});

	it('Nikola Tesla: born in today’s Croatia, citizen of the United States', async () => {
		expect(accepted(await check('tesla', 'HRV', 'history-science'))).toBe(true);
		expect(accepted(await check('tesla', 'USA', 'history-science'))).toBe(true);
	});
});

describe('the United Kingdom: birthplace picks the nation', () => {
	it('Gareth Bale (born in Cardiff) is Welsh, not English', async () => {
		expect(accepted(await check('bale', 'WLS', 'athletes'))).toBe(true);
		expect(rejected(await check('bale', 'ENG', 'athletes'))).toBe(true);
	});

	it('Rory McIlroy is from Northern Ireland, Sean Connery from Scotland, David Beckham from England', async () => {
		expect(accepted(await check('mcilroy', 'NIR', 'athletes'))).toBe(true);
		expect(rejected(await check('mcilroy', 'SCT', 'athletes'))).toBe(true);
		expect(accepted(await check('connery', 'SCT', 'celebrities'))).toBe(true);
		expect(rejected(await check('connery', 'ENG', 'celebrities'))).toBe(true);
		expect(accepted(await check('beckham', 'ENG', 'athletes'))).toBe(true);
		expect(rejected(await check('beckham', 'WLS', 'athletes'))).toBe(true);
	});

	it('a UK citizen born outside the UK fits all four nations (Freddie Mercury, born in Zanzibar)', async () => {
		for (const nation of ['ENG', 'SCT', 'WLS', 'NIR']) expect(accepted(await check('mercury', nation, 'celebrities')), nation).toBe(true);
		// …and Tanzania, where he was born
		expect(accepted(await check('mercury', 'TZA', 'celebrities'))).toBe(true);
	});
});

// ---------- Real or fictional ----------

describe('real people and fictional characters', () => {
	it('Sherlock Holmes is from England: a UK citizen in the story, and most of his works are set in London', async () => {
		expect((await facts('sherlock')).kind).toBe('fictional');
		expect(accepted(await check('sherlock', 'ENG', 'fictional'))).toBe(true);
		// 2+ works set in England pick the UK nation; one Arsène Lupin crossover in Paris isn't enough for France
		expect(rejected(await check('sherlock', 'SCT', 'fictional'))).toBe(true);
		expect(rejected(await check('sherlock', 'FRA', 'fictional'))).toBe(true);
	});

	it('Spider-Man is from the USA, not every country one of his games or films visits', async () => {
		expect(accepted(await check('spiderman', 'USA', 'fictional'))).toBe(true);
		for (const country of ['JPN', 'NPL', 'EGY', 'ITA', 'CZE']) {
			expect(rejected(await check('spiderman', country, 'fictional')), country).toBe(true);
		}
	});

	it('a character who only lives in a made-up world counts for no country (Aang, Pikachu)', async () => {
		// Aang: one work in Wikidata says Vietnam; one work isn't enough
		for (const country of ['VNM', 'CHN', 'JPN']) {
			expect(await check('aang', country, 'fictional')).toEqual({ decided: true, accepted: false, reason: 'From a fictional world, no real country' });
		}
		expect(await check('pikachu', 'JPN', 'fictional')).toEqual({ decided: true, accepted: false, reason: 'From a fictional world, no real country' });
	});

	it('the country where a work was made doesn’t count', async () => {
		const f = await facts('pikachu');
		expect(f.kind).toBe('fictional');
		expect(f.storyCountries).toEqual([]);
	});

	it('a fictional character can’t be named for a real-people category', async () => {
		const v = await check('sherlock', 'ENG', 'celebrities');
		expect(v).toEqual({ decided: true, accepted: false, reason: 'Sherlock Holmes is a fictional character, not a real person' });
	});

	it('a real person can’t be named as a fictional character', async () => {
		const v = await check('messi', 'ARG', 'fictional');
		expect(v).toEqual({ decided: true, accepted: false, reason: 'Lionel Messi is a real person, not a fictional character' });
	});

	it('Harry Potter is a fictional character from England (his own story location)', async () => {
		expect(accepted(await check('potter', 'ENG', 'fictional'))).toBe(true);
		const v = await check('potter', 'USA', 'fictional');
		expect(rejected(v)).toBe(true);
		expect(v.reason).toMatch(/^Not from United States \(.*United Kingdom/);
	});
});

// ---------- Categories ----------

describe('categories (1.3, 3.1): occupations decide, several jobs fit all (3.2)', () => {
	it('Athletes: footballers and golfers', async () => {
		expect(accepted(await check('bale', 'WLS', 'athletes'))).toBe(true);
		expect(accepted(await check('mcilroy', 'NIR', 'athletes'))).toBe(true);
	});

	it('History & Science: scientists, inventors, leaders', async () => {
		expect(accepted(await check('curie', 'FRA', 'history-science'))).toBe(true);
		expect(accepted(await check('tesla', 'USA', 'history-science'))).toBe(true);
		expect(accepted(await check('napoleon', 'FRA', 'history-science'))).toBe(true);
	});

	it('Celebrities: singers and musicians', async () => {
		expect(accepted(await check('swift', 'USA', 'celebrities'))).toBe(true);
		expect(accepted(await check('mercury', 'ENG', 'celebrities'))).toBe(true);
	});

	it('the wrong category is rejected, naming their occupations', async () => {
		const v = await check('swift', 'USA', 'athletes');
		expect(rejected(v)).toBe(true);
		expect(v.reason).toMatch(/^Not a sportsperson \(.*singer/);
		expect(rejected(await check('messi', 'ARG', 'history-science'))).toBe(true);
	});
});

// ---------- Can't decide → the table votes ----------

describe('when Wikidata can’t decide, the table votes instead', () => {
	const base: PersonFacts = {
		qid: 'Q1',
		label: 'Someone',
		kind: 'human',
		citizenships: [],
		birthplace: null,
		sportCountries: [],
		storyCountries: [],
		occupations: [],
		hasSport: false,
		diedYear: null,
	};

	it('no nationality at all', () => {
		expect(judge(base, 'ARG', 'athletes', names)).toEqual({ decided: false, reason: 'Wikidata doesn’t say which country Someone is from' });
	});

	it('a country that isn’t on the map', () => {
		const f = { ...base, citizenships: [{ qid: 'Q999', label: 'Atlantis', codes: [] }] };
		expect(judge(f, 'ARG', 'athletes', names)).toMatchObject({ decided: false, reason: expect.stringContaining('Atlantis') });
	});

	it('nothing about what they do', () => {
		const f = { ...base, citizenships: [{ qid: 'Q414', label: 'Argentina', codes: ['ARG'] }] };
		expect(judge(f, 'ARG', 'athletes', names)).toMatchObject({ decided: false });
	});

	it('not a person at all (a film, a club) is a clear no', () => {
		expect(judge({ ...base, kind: 'other' }, 'ARG', 'athletes', names)).toMatchObject({ decided: true, accepted: false });
	});

	it('History & Science: anyone who died before 1900 counts as a historical figure', () => {
		const f = { ...base, citizenships: [{ qid: 'Q142', label: 'France', codes: ['FRA'] }], occupations: [{ qid: 'Q1', label: 'farmer', categories: [] }], diedYear: 1850 };
		expect(judge(f, 'FRA', 'history-science', names)).toEqual({ decided: true, accepted: true, reason: 'Someone: France, historical figure (died 1850)' });
		expect(judge({ ...f, diedYear: 1950 }, 'FRA', 'history-science', names)).toMatchObject({ decided: true, accepted: false });
	});
});
