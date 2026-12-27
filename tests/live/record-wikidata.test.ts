// Records real Wikipedia/Wikidata answers for the name-check tests.
// Skipped normally. To refresh the saved examples (needs the internet):
//   RECORD_WIKIDATA=1 npx vitest run tests/live
// It runs the real lookup code with an in-memory cache and saves that cache to
// tests/fixtures/wikidata-cache.json, which tests/namecheck.test.ts reads offline.
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import map from '../../public/assets/map/countries.json';
import { personFacts } from '../../shared/wikidata';
import { memoryCache, searchPeople, wikidataSource } from '../../src/server/wikimedia';

/** What people type, and who it should find. */
export const EXAMPLES: Record<string, string> = {
	Messi: 'Q615',
	'Gareth Bale': 'Q184586',
	'Freddie Mercury': 'Q15869',
	'Sherlock Holmes': 'Q4653',
	'Marie Curie': 'Q7186',
	'Lev Yashin': 'Q167828',
	'Rory McIlroy': '',
	'Sean Connery': '',
	'David Beckham': '',
	'Nikola Tesla': '',
	'Ataturk': '',
	'Emil Zatopek': '',
	'Taylor Swift': '',
	'Harry Potter': '',
	Napoleon: '',
	Pikachu: '',
	'Spider-Man': '',
	Aang: '',
	'Novak Djokovic': '',
	'Albert Einstein': '',
};

describe.skipIf(!process.env.RECORD_WIKIDATA)('record Wikidata examples', () => {
	it('records searches and facts', { timeout: 300_000 }, async () => {
		// Start from the saved answers: only what's new is fetched.
		let saved: Record<string, string> = {};
		try {
			saved = JSON.parse(readFileSync(new URL('../fixtures/wikidata-cache.json', import.meta.url), 'utf8'));
		} catch {
			// No saved file yet.
		}
		const cache = memoryCache(saved);
		const codes = new Set(map.countries.map((c) => c.code));
		const found: Record<string, string> = {};
		for (const query of Object.keys(EXAMPLES)) {
			const source = wikidataSource(cache, { maxRequests: 200, timeoutMs: 15_000 });
			const people = await searchPeople(query, cache, source, { timeoutMs: 15_000 });
			if (people.length === 0) {
				const results = JSON.parse((await cache.get(`search:${query.toLowerCase()}`)) ?? '[]') as { id: string; label: string }[];
				const classes = await Promise.all(results.map(async (r) => `${r.id} ${r.label}: ${await cache.get(`classes:${r.id}`)}`));
				throw new Error(`${query}: nobody found. Search results and cached classes:\n${classes.join('\n')}`);
			}
			const top = people[0];
			found[query] = top.id;
			await personFacts(top.id, source, codes, { label: top.label, description: top.description });
			console.log(query, '→', top.id, top.label, `(${source.requests()} requests)`);
		}
		const sorted = Object.fromEntries([...cache.data.entries()].sort(([a], [b]) => a.localeCompare(b)));
		writeFileSync(new URL('../fixtures/wikidata-cache.json', import.meta.url), JSON.stringify(sorted, null, '\t') + '\n');
		console.log(JSON.stringify(found, null, 2));
	});
});
