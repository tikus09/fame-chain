// The automatic name check (rulebook section 3), Phase 5.
//
// personFacts() collects what Wikidata says about someone (real or fictional,
// countries, occupations) through a WikidataSource; judge() decides whether
// they fit the picked country and drawn category, with a reason everyone can
// read. Both are pure apart from the source: the server passes one that calls
// the Wikidata API (with a D1 cache), the tests pass saved examples.
//
// All the rules (which countries, old countries, UK nations, categories) are
// in shared/name-check-rules.ts.
import type { Category } from './config';
import {
	CATEGORIES,
	COUNTRY_BY_QID,
	FICTIONAL_CHARACTER,
	HISTORICAL_COUNTRIES,
	HUMAN,
	FICTIONAL_WORLD_REASON,
	NATIONALITY,
	TERRITORY_ISO,
	UK_NATIONS,
	UNITED_KINGDOM,
} from './name-check-rules';

// ---------------------------------------------------------------------------
// Where the data comes from
// ---------------------------------------------------------------------------

/** What Wikidata says about one item, straight from the data (best-ranked values). */
export interface RawPerson {
	/** Instance of (P31). */
	classes: string[];
	/** Country of citizenship (P27). */
	citizenships: string[];
	/** Place of birth (P19). */
	birthplaces: string[];
	/** The country each birthplace is in today (P19 → P17). */
	birthCountries: string[];
	/** Country for sport (P1532). */
	sportCountries: string[];
	/** Occupation (P106). */
	occupations: string[];
	/** Sport (P641). */
	sports: string[];
	/** Date of death (P570), e.g. "1934-07-04T00:00:00Z". */
	died: string[];
	/** Where their own story is set: narrative location (P840) of the item or its fictional universe (P1080). */
	storyPlaces: string[];
	/** The real country each of those places is in (P17). Made-up places have none. */
	storyCountries: string[];
	/** For each work they appear in (P1441): a real place it is set in (P840) and that place's country (P17). */
	workPlaces: { work: string; place: string; country: string }[];
	/** Country → its ISO 3166-1 alpha-3 code (P298), where Wikidata has one. */
	iso: Record<string, string>;
}

export interface WikidataSource {
	person(qid: string): Promise<RawPerson>;
	/** Instance of (P31) for several items: used to keep only people in search results. */
	classes(qids: string[]): Promise<Record<string, string[]>>;
	/**
	 * Which of `targets` each item reaches by following `property` any number of
	 * times: P279 "subclass of" (association football player → … → athlete) or
	 * P131 "located in" (Cardiff → … → Wales).
	 */
	reach(items: string[], property: 'P279' | 'P131', targets: string[]): Promise<Record<string, string[]>>;
	/** English labels. */
	labels(ids: string[]): Promise<Record<string, string>>;
}

// ---------------------------------------------------------------------------
// Facts about a person
// ---------------------------------------------------------------------------

/** A country as Wikidata names it, and the game's country codes it counts for. */
export interface Place {
	qid: string;
	label: string;
	codes: string[];
}

export interface PersonFacts {
	qid: string;
	label: string;
	description?: string;
	kind: 'human' | 'fictional' | 'other';
	citizenships: Place[];
	/** The country their birthplace is in today. */
	birthplace: Place | null;
	/** Countries they represented in sport. */
	sportCountries: Place[];
	/** Fictional characters: the real countries their story is set in. */
	storyCountries: Place[];
	occupations: { qid: string; label: string; categories: Category[] }[];
	hasSport: boolean;
	diedYear: number | null;
}

/** Occupation root (e.g. Q2066131 athlete) → the categories it stands for. */
export const OCCUPATION_ROOTS: Record<string, Category[]> = (() => {
	const roots: Record<string, Category[]> = {};
	for (const [category, rule] of Object.entries(CATEGORIES)) {
		for (const qid of Object.keys(rule.occupations)) (roots[qid] ??= []).push(category as Category);
	}
	return roots;
})();

const UK_CODES = Object.values(UK_NATIONS);

/** Real person, fictional character, or neither (a film, a list…), from the item's classes. */
export async function kindOf(classes: string[], source: WikidataSource): Promise<PersonFacts['kind']> {
	if (classes.includes(HUMAN)) return 'human';
	if (classes.length === 0) return 'other';
	if (classes.includes(FICTIONAL_CHARACTER)) return 'fictional';
	const reached = await source.reach(classes, 'P279', [FICTIONAL_CHARACTER]);
	return Object.values(reached).some((r) => r.length > 0) ? 'fictional' : 'other';
}

/** Keeps the real people and fictional characters among search results (in order). */
export async function onlyPeople<T extends { id: string }>(results: T[], source: WikidataSource): Promise<T[]> {
	const ids = results.map((r) => r.id).filter((id) => /^Q\d+$/.test(id));
	if (ids.length === 0) return [];
	const classes = await source.classes(ids);
	// One question for all the non-human classes: which are kinds of fictional character?
	const otherClasses = [...new Set(Object.values(classes).flat())].filter((c) => c !== HUMAN && c !== FICTIONAL_CHARACTER);
	const fictional = new Set([FICTIONAL_CHARACTER]);
	if (otherClasses.length > 0) {
		const reached = await source.reach(otherClasses, 'P279', [FICTIONAL_CHARACTER]);
		for (const [c, r] of Object.entries(reached)) if (r.length > 0) fictional.add(c);
	}
	return results.filter((r) => (classes[r.id] ?? []).some((c) => c === HUMAN || fictional.has(c)));
}

function parseYear(time: string | undefined): number | null {
	const match = time?.match(/^([+-]?\d{1,6})-/);
	return match ? Number(match[1]) : null;
}

/**
 * Collects the facts the check needs about one item. `validCodes` are the
 * game's country codes (from countries.json).
 */
export async function personFacts(
	qid: string,
	source: WikidataSource,
	validCodes: ReadonlySet<string>,
	known: { label?: string; description?: string } = {},
): Promise<PersonFacts> {
	const raw = await source.person(qid);
	const kind = await kindOf(raw.classes, source);

	// Birthplace: its country today, and the UK nation it's in (if it's in the UK)
	const birthCountry = raw.birthCountries[0] ?? null;
	let birthNation: string | null = null;
	if (birthCountry === UNITED_KINGDOM && raw.birthplaces.length > 0) {
		const reached = await source.reach(raw.birthplaces.slice(0, 1), 'P131', Object.keys(UK_NATIONS));
		const nation = Object.values(reached).flat()[0];
		birthNation = nation ? UK_NATIONS[nation] : null;
	}

	// Occupations → categories
	const reachedRoots = raw.occupations.length > 0 ? await source.reach(raw.occupations, 'P279', Object.keys(OCCUPATION_ROOTS)) : {};

	// Fictional characters: the real countries their story is set in (3.5), and
	// the UK nation of those places (a story set in London is set in England).
	// Their own story places count; a work's place counts if enough of their works agree.
	const useStory = kind === 'fictional' && NATIONALITY.fictionalStoryPlace;
	const needed = NATIONALITY.fictionalWorksNeeded;
	const worksPer = (pairs: [string, string][]) => {
		const works = new Map<string, Set<string>>();
		for (const [key, work] of pairs) (works.get(key) ?? works.set(key, new Set()).get(key)!).add(work);
		return [...works].filter(([, w]) => w.size >= needed).map(([key]) => key);
	};
	const storyIds = useStory
		? [...new Set([...raw.storyCountries, ...worksPer(raw.workPlaces.map((e) => [e.country, e.work]))])]
		: [];
	let storyNations: string[] = [];
	if (useStory) {
		const ownUk = raw.storyCountries.includes(UNITED_KINGDOM) ? raw.storyPlaces.slice(0, 8) : [];
		const workUk = raw.workPlaces.filter((e) => e.country === UNITED_KINGDOM);
		const places = [...new Set([...ownUk, ...workUk.map((e) => e.place)])].slice(0, 20);
		if (places.length > 0) {
			const reached = await source.reach(places, 'P131', Object.keys(UK_NATIONS));
			const nationOf = (place: string) => (reached[place] ?? []).map((n) => UK_NATIONS[n])[0];
			const own = ownUk.map(nationOf).filter((n): n is string => !!n);
			const fromWorks = worksPer(workUk.map((e) => [nationOf(e.place) ?? '', e.work] as [string, string]).filter(([n]) => n));
			storyNations = [...new Set([...own, ...fromWorks])];
		}
	}

	const countryIds = [...new Set([...raw.citizenships, ...raw.sportCountries, ...storyIds, ...(birthCountry ? [birthCountry] : [])])];
	const labels = await source.labels([...new Set([qid, ...countryIds, ...raw.occupations])]);

	// The UK nations a UK citizen (or a story in the UK) counts for: by birthplace,
	// or for fictional characters by where the story is set; otherwise all four.
	const ukNations = kind === 'fictional' ? storyNations : birthNation ? [birthNation] : [];
	const ukCodes = () => (ukNations.length > 0 ? ukNations : UK_CODES);
	function codesOf(id: string, birthCodes: string[] = []): string[] {
		const historical = HISTORICAL_COUNTRIES[id];
		if (historical) {
			const today = historical.today === 'UK' ? ukCodes() : historical.today;
			// Born in one of today's countries: that one only (a Soviet citizen born in Kyiv: Ukraine).
			const born = today.filter((c) => birthCodes.includes(c));
			return born.length > 0 ? born : today;
		}
		if (id === UNITED_KINGDOM) return ukCodes();
		if (COUNTRY_BY_QID[id]) return [COUNTRY_BY_QID[id]];
		const iso = raw.iso[id];
		if (!iso) return [];
		if (validCodes.has(iso)) return [iso];
		return TERRITORY_ISO[iso] ?? [];
	}
	const birthCodes = birthCountry ? codesOf(birthCountry) : [];
	const place = (id: string, refine = true): Place => ({
		qid: id,
		label: HISTORICAL_COUNTRIES[id]?.name ?? labels[id] ?? id,
		codes: codesOf(id, refine ? birthCodes : []),
	});

	return {
		qid,
		label: known.label ?? labels[qid] ?? qid,
		description: known.description,
		kind,
		citizenships: raw.citizenships.map((id) => place(id)),
		birthplace: birthCountry ? place(birthCountry, false) : null,
		sportCountries: raw.sportCountries.map((id) => place(id)),
		storyCountries: storyIds.map((id) => place(id, false)),
		occupations: raw.occupations.map((id) => ({
			qid: id,
			label: labels[id] ?? id,
			categories: [...new Set((reachedRoots[id] ?? []).flatMap((root) => OCCUPATION_ROOTS[root] ?? []))],
		})),
		hasSport: raw.sports.length > 0,
		diedYear: parseYear(raw.died[0]),
	};
}


// ---------------------------------------------------------------------------
// The verdict
// ---------------------------------------------------------------------------

export type Verdict =
	| { decided: true; accepted: boolean; reason: string }
	/** Not enough data: the table votes instead. */
	| { decided: false; reason: string };

/** The countries a person counts for, and where each came from (for the reason). */
export function countriesOf(facts: PersonFacts): { codes: Set<string>; sources: { via: string; places: Place[] }[]; known: boolean } {
	const sources: { via: string; places: Place[] }[] = [];
	if (facts.kind === 'fictional') {
		// Citizenship in the story, and the real countries the story is set in (3.5).
		if (facts.citizenships.length > 0) sources.push({ via: 'citizenship', places: facts.citizenships });
		if (NATIONALITY.fictionalStoryPlace && facts.storyCountries.length > 0) sources.push({ via: 'story set in', places: facts.storyCountries });
	} else {
		if (NATIONALITY.citizenship && facts.citizenships.length > 0) sources.push({ via: 'citizenship', places: facts.citizenships });
		if (NATIONALITY.birthplace && facts.birthplace) sources.push({ via: 'born in', places: [facts.birthplace] });
		if (NATIONALITY.countryForSport && facts.sportCountries.length > 0) sources.push({ via: 'represented', places: facts.sportCountries });
	}
	const codes = new Set(sources.flatMap((s) => s.places.flatMap((p) => p.codes)));
	return { codes, sources, known: codes.size > 0 };
}

/** Does the person fit the category? Which occupation (or other reason) makes them fit. */
export function categoryMatch(facts: PersonFacts, category: Category): { fits: boolean; because?: string; known: boolean } {
	if (category === 'fictional') return { fits: facts.kind === 'fictional', because: 'fictional character', known: true };
	if (category === 'friends-family') return { fits: false, known: false };
	const rule = CATEGORIES[category];
	// Of the occupations that fit, prefer one their description mentions ("American singer-songwriter").
	const fitting = facts.occupations.filter((o) => o.categories.includes(category));
	const description = facts.description?.toLowerCase() ?? '';
	const occupation = fitting.find((o) => description.includes(o.label.toLowerCase())) ?? fitting[0];
	if (occupation) return { fits: true, because: occupation.label, known: true };
	if (rule.sportCounts && facts.hasSport) return { fits: true, because: 'sportsperson', known: true };
	if (rule.historicalBefore !== undefined && facts.diedYear !== null && facts.diedYear < rule.historicalBefore) {
		return { fits: true, because: `historical figure (died ${facts.diedYear})`, known: true };
	}
	const known = facts.occupations.length > 0 || facts.hasSport || facts.diedYear !== null;
	return { fits: false, known };
}

/**
 * Judges a pick: real or fictional, the country, the category (rulebook 3.1, 3.2, 3.5).
 * `countryNames`: code → name, for the reason text.
 */
export function judge(facts: PersonFacts, country: string, category: Category, countryNames: Record<string, string>): Verdict {
	const name = facts.label;
	const countryName = countryNames[country] ?? country;

	// 1. Real person, or fictional character
	if (category === 'fictional') {
		if (facts.kind === 'human') return { decided: true, accepted: false, reason: `${name} is a real person, not a fictional character` };
		if (facts.kind !== 'fictional') return { decided: true, accepted: false, reason: `${name} isn’t a fictional character` };
	} else {
		if (facts.kind === 'fictional') return { decided: true, accepted: false, reason: `${name} is a fictional character, not a real person` };
		if (facts.kind !== 'human') return { decided: true, accepted: false, reason: `${name} isn’t a person` };
	}

	// 2. Country (several nationalities: all count)
	const { codes, sources, known } = countriesOf(facts);
	// A fictional character with no real country in their story: a clear no (3.5).
	if (facts.kind === 'fictional' && sources.length === 0) {
		return { decided: true, accepted: false, reason: FICTIONAL_WORLD_REASON };
	}
	if (!known) {
		const mentioned = sources.flatMap((s) => s.places.map((p) => p.label));
		return {
			decided: false,
			reason:
				mentioned.length > 0
					? `Couldn’t match ${name}’s country (${mentioned.join(', ')}) to the map`
					: `Wikidata doesn’t say which country ${name} is from`,
		};
	}
	if (!codes.has(country)) {
		const detail = sources.map((s) => `${s.via}: ${[...new Set(s.places.map((p) => p.label))].join(', ')}`).join('; ');
		return { decided: true, accepted: false, reason: `Not from ${countryName} (${detail})` };
	}

	// 3. Category (several jobs: all count)
	const match = categoryMatch(facts, category);
	if (!match.fits) {
		if (!match.known) {
			return { decided: false, reason: `Wikidata doesn’t say enough about what ${name} does` };
		}
		const rule = category === 'fictional' || category === 'friends-family' ? null : CATEGORIES[category];
		const jobs = facts.occupations.map((o) => o.label).slice(0, 4);
		return {
			decided: true,
			accepted: false,
			reason: `Not ${/^[aeiou]/i.test(rule?.label ?? category) ? 'an' : 'a'} ${rule?.label ?? category}${jobs.length > 0 ? ` (${jobs.join(', ')})` : ''}`,
		};
	}
	return { decided: true, accepted: true, reason: `${name}: ${countryName}, ${match.because}` };
}

// ---------------------------------------------------------------------------
// Search results
// ---------------------------------------------------------------------------

export interface Candidate {
	/** "Q615", or "extra:12" for an approved suggestion (checked before Wikipedia). */
	id: string;
	label: string;
	description?: string;
	image?: string;
}

/** Reads a Wikipedia search answer (generator=search with pageprops, pageimages, description). */
export function parseWikipediaSearch(json: unknown): Candidate[] {
	const pages = ((json as { query?: { pages?: unknown[] } })?.query?.pages ?? []) as {
		index?: number;
		title: string;
		description?: string;
		pageprops?: { wikibase_item?: string };
		thumbnail?: { source?: string };
	}[];
	return [...pages]
		.sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
		.filter((p) => p.pageprops?.wikibase_item)
		.map((p) => ({
			id: p.pageprops!.wikibase_item!,
			label: p.title.replace(/ \([^)]*\)$/, ''),
			description: p.description,
			image: p.thumbnail?.source,
		}));
}

/** The Wikipedia search URL for what the player typed. */
export function wikipediaSearchUrl(query: string, limit = 20): string {
	return (
		'https://en.wikipedia.org/w/api.php?' +
		new URLSearchParams({
			action: 'query',
			format: 'json',
			formatversion: '2',
			generator: 'search',
			gsrsearch: query,
			gsrlimit: String(limit),
			gsrnamespace: '0',
			prop: 'pageprops|pageimages|description',
			ppprop: 'wikibase_item',
			piprop: 'thumbnail',
			pithumbsize: '160',
		})
	);
}

/**
 * Judges a pick in any category (Revolution, Open Season, 6.4): the person must
 * be from the country and fit at least one category that can be checked (Athletes,
 * History & Science, Celebrities), or be a fictional character from it.
 */
export function judgeAny(facts: PersonFacts, country: string, countryNames: Record<string, string>): Verdict {
	if (facts.kind === 'fictional') return judge(facts, country, 'fictional', countryNames);
	const verdicts = (['athletes', 'history-science', 'celebrities'] as const).map((c) => judge(facts, country, c, countryNames));
	const accepted = verdicts.find((v) => v.decided && v.accepted);
	if (accepted) return accepted;
	const undecided = verdicts.find((v) => !v.decided);
	if (undecided) return undecided;
	const reasons = [...new Set(verdicts.map((v) => v.reason))];
	if (reasons.length === 1) return verdicts[0];
	return { decided: true, accepted: false, reason: `Not an athlete, historical figure, scientist or celebrity (${facts.occupations.map((o) => o.label).slice(0, 4).join(', ') || 'no known job'})` };
}
