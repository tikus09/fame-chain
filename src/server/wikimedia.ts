// Talking to Wikipedia and Wikidata (Phase 5), with a cache.
//
// Every answer is cached (in D1 on the server, see d1Cache), so a name that has
// been checked before is instant and Wikimedia isn't asked twice. Requests
// carry a User-Agent that says who we are, as Wikimedia asks
// (https://meta.wikimedia.org/wiki/User-Agent_policy). No Cloudflare imports
// here, so the tests can use it too.
//
// A check needs only a few requests: one Wikipedia search, one Wikidata query
// for the person, and small "is X a kind of Y" questions that are cached per
// item (occupations and places hardly ever change).
import {
	onlyPeople,
	parseWikipediaSearch,
	wikipediaSearchUrl,
	type Candidate,
	type RawPerson,
	type WikidataSource,
} from '../../shared/wikidata';

export const USER_AGENT = 'FameChain/0.1 (https://fame-chain.top4.workers.dev; party game name checks)';

/** A small key → text store. */
export interface Cache {
	get(key: string): Promise<string | null>;
	put(key: string, value: string): Promise<void>;
}

export function memoryCache(initial: Record<string, string> = {}): Cache & { data: Map<string, string> } {
	const data = new Map(Object.entries(initial));
	return { data, get: async (k) => data.get(k) ?? null, put: async (k, v) => void data.set(k, v) };
}

/** Cached lookups in D1 (table wikimedia_cache, migration 0002). Entries older than `maxAgeMs` are fetched again. */
export function d1Cache(db: D1Database, maxAgeMs = 30 * 24 * 60 * 60 * 1000): Cache {
	return {
		async get(key) {
			const row = await db
				.prepare('SELECT value, fetched_at FROM wikimedia_cache WHERE key = ?')
				.bind(key)
				.first<{ value: string; fetched_at: number }>();
			return row && Date.now() - row.fetched_at < maxAgeMs ? row.value : null;
		},
		async put(key, value) {
			await db
				.prepare(
					'INSERT INTO wikimedia_cache (key, value, fetched_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, fetched_at = excluded.fetched_at',
				)
				.bind(key, value, Date.now())
				.run();
		},
	};
}

/** Wikimedia didn't answer in time, answered with an error, or we asked too many times. */
export class WikimediaError extends Error {}

export interface FetchOptions {
	/** Per request. */
	timeoutMs?: number;
	/** At most this many requests to Wikimedia per lookup (Workers allow 50 per event). */
	maxRequests?: number;
	fetch?: typeof fetch;
}

/** Fetches JSON from Wikimedia, counting requests against a budget. */
function fetcher(options: FetchOptions) {
	const { timeoutMs = 6000, maxRequests = 20, fetch: fetchImpl = (...args: Parameters<typeof fetch>) => fetch(...args) } = options;
	let requests = 0;
	return {
		requests: () => requests,
		async json(url: string): Promise<unknown> {
			// One retry after a short pause if Wikimedia is busy (429) or hiccups (5xx, network).
			for (let attempt = 0; ; attempt++) {
				if (requests >= maxRequests) throw new WikimediaError('Too many lookups for one name');
				requests++;
				let problem: string;
				try {
					const response = await fetchImpl(url, {
						headers: { 'User-Agent': USER_AGENT, 'Api-User-Agent': USER_AGENT, Accept: 'application/json' },
						signal: AbortSignal.timeout(timeoutMs),
					});
					if (response.ok) {
						const json = (await response.json()) as { error?: { code?: string; info?: string } };
						// The MediaWiki API reports some problems ("search is too busy") inside a 200 answer.
						if (!json?.error) return json;
						problem = `Wikimedia: ${json.error.info ?? json.error.code ?? 'error'}`;
					} else problem = `Wikimedia answered ${response.status}`;
					if (!response.ok && response.status !== 429 && response.status < 500) throw new WikimediaError(problem);
				} catch (error) {
					if (error instanceof WikimediaError) throw error;
					problem = `Wikimedia didn’t answer (${(error as Error).name})`;
				}
				if (attempt >= 1) throw new WikimediaError(problem);
				await new Promise((resolve) => setTimeout(resolve, 700));
			}
		},
	};
}

type Binding = Record<string, { value: string } | undefined>;
const idOf = (uri: string | undefined) => uri?.split('/').pop() ?? '';
const entities = (ids: string[]) => ids.map((id) => `wd:${id}`).join(' ');
const isQid = (id: string) => /^Q\d+$/.test(id);

/** A short fingerprint of a target list, so cached "reach" answers change when the rules do. */
function fingerprint(items: string[]): string {
	let h = 5381;
	for (const c of [...items].sort().join(',')) h = ((h << 5) + h + c.charCodeAt(0)) | 0;
	return (h >>> 0).toString(36);
}

/** A WikidataSource backed by the Wikidata Query Service and API, through the cache. */
export function wikidataSource(cache: Cache, options: FetchOptions = {}): WikidataSource & { requests: () => number } {
	const net = fetcher(options);
	const sparql = async (query: string): Promise<Binding[]> => {
		const json = (await net.json('https://query.wikidata.org/sparql?' + new URLSearchParams({ query, format: 'json' }))) as {
			results?: { bindings?: Binding[] };
		};
		return json.results?.bindings ?? [];
	};

	/** Reads cached entries for `ids`, fetches the rest at once, caches them. */
	async function batched<T>(prefix: string, ids: string[], fetchMissing: (missing: string[]) => Promise<Record<string, T>>): Promise<Record<string, T>> {
		const out: Record<string, T> = {};
		const missing: string[] = [];
		for (const id of new Set(ids)) {
			const cached = await cache.get(`${prefix}${id}`);
			if (cached !== null) out[id] = JSON.parse(cached);
			else missing.push(id);
		}
		if (missing.length > 0) {
			const fetched = await fetchMissing(missing);
			for (const id of missing) {
				out[id] = fetched[id];
				await cache.put(`${prefix}${id}`, JSON.stringify(fetched[id]));
			}
		}
		return out;
	}

	return {
		requests: net.requests,

		async person(qid) {
			if (!isQid(qid)) throw new WikimediaError('Not a Wikidata item');
			return (
				// 'v3': story places were added (Phase 6a), so older cached entries are fetched again.
				await batched<RawPerson>('person:v3:', [qid], async () => {
					const rows = await sparql(`SELECT ?p ?v ?iso ?w ?pl WHERE { VALUES ?item { wd:${qid} }
  { ?item wdt:P31 ?v BIND("P31" AS ?p) }
  UNION { ?item wdt:P27 ?v BIND("P27" AS ?p) OPTIONAL { ?v wdt:P298 ?iso } }
  UNION { ?item wdt:P19 ?v BIND("P19" AS ?p) }
  UNION { ?item wdt:P19/wdt:P17 ?v BIND("P17" AS ?p) OPTIONAL { ?v wdt:P298 ?iso } }
  UNION { ?item wdt:P1532 ?v BIND("P1532" AS ?p) OPTIONAL { ?v wdt:P298 ?iso } }
  UNION { ?item wdt:P106 ?v BIND("P106" AS ?p) }
  UNION { ?item wdt:P641 ?v BIND("P641" AS ?p) }
  UNION { ?item wdt:P570 ?v BIND("P570" AS ?p) }
  UNION { ?item wdt:P840|(wdt:P1080/wdt:P840) ?v BIND("story" AS ?p) }
  UNION { ?item (wdt:P840|(wdt:P1080/wdt:P840))/wdt:P17 ?v BIND("storyCountry" AS ?p) OPTIONAL { ?v wdt:P298 ?iso } }
  UNION { ?item wdt:P1441 ?w . ?w wdt:P840 ?pl . ?pl wdt:P17 ?v BIND("workCountry" AS ?p) OPTIONAL { ?v wdt:P298 ?iso } } }`);
					const raw: RawPerson = {
						classes: [],
						citizenships: [],
						birthplaces: [],
						birthCountries: [],
						sportCountries: [],
						occupations: [],
						sports: [],
						died: [],
						storyPlaces: [],
						storyCountries: [],
						workPlaces: [],
						iso: {},
					};
					const field: Record<string, keyof Omit<RawPerson, 'iso' | 'workPlaces'>> = {
						P31: 'classes',
						P27: 'citizenships',
						P19: 'birthplaces',
						P17: 'birthCountries',
						P1532: 'sportCountries',
						P106: 'occupations',
						P641: 'sports',
						P570: 'died',
						story: 'storyPlaces',
						storyCountry: 'storyCountries',
					};
					for (const row of rows) {
						if (row.p?.value === 'workCountry') {
							const entry = { work: idOf(row.w?.value), place: idOf(row.pl?.value), country: idOf(row.v?.value) };
							if (entry.work && entry.place && entry.country && !raw.workPlaces.some((e) => e.work === entry.work && e.place === entry.place)) raw.workPlaces.push(entry);
							if (row.iso?.value) raw.iso[entry.country] = row.iso.value;
							continue;
						}
						const key = field[row.p?.value ?? ''];
						const value = row.p?.value === 'P570' ? (row.v?.value ?? '') : idOf(row.v?.value);
						if (!key || !value || value.startsWith('.well-known')) continue; // skip "unknown value"
						if (!raw[key].includes(value)) raw[key].push(value);
						if (row.iso?.value) raw.iso[value] = row.iso.value;
					}
					return { [qid]: raw };
				})
			)[qid];
		},

		classes(qids) {
			return batched<string[]>('classes:', qids.filter(isQid), async (missing) => {
				const rows = await sparql(`SELECT ?item ?c WHERE { VALUES ?item { ${entities(missing)} } ?item wdt:P31 ?c }`);
				const out: Record<string, string[]> = Object.fromEntries(missing.map((id) => [id, []]));
				for (const row of rows) out[idOf(row.item?.value)]?.push(idOf(row.c?.value));
				return out;
			});
		},

		reach(items, property, targets) {
			return batched<string[]>(`reach:${property}:${fingerprint(targets)}:`, items.filter(isQid), async (missing) => {
				const rows = await sparql(
					`SELECT DISTINCT ?item ?t WHERE { VALUES ?item { ${entities(missing)} } VALUES ?t { ${entities(targets)} } ?item wdt:${property}* ?t }`,
				);
				const out: Record<string, string[]> = Object.fromEntries(missing.map((id) => [id, []]));
				for (const row of rows) {
					const list = out[idOf(row.item?.value)];
					const t = idOf(row.t?.value);
					if (list && !list.includes(t)) list.push(t);
				}
				return out;
			});
		},

		labels(ids) {
			return batched<string>('label:', ids.filter(isQid), async (missing) => {
				const out: Record<string, string> = {};
				for (let i = 0; i < missing.length; i += 50) {
					const batch = missing.slice(i, i + 50);
					const json = (await net.json(
						'https://www.wikidata.org/w/api.php?' +
							new URLSearchParams({ action: 'wbgetentities', format: 'json', props: 'labels', languages: 'en', languagefallback: '1', ids: batch.join('|') }),
					)) as { entities?: Record<string, { labels?: { en?: { value?: string } } }> };
					for (const id of batch) out[id] = json.entities?.[id]?.labels?.en?.value ?? id;
				}
				return out;
			});
		},
	};
}

/**
 * Up to `limit` people matching what the player typed: a Wikipedia search
 * (so "Messi" finds Lionel Messi), keeping only real people and fictional characters.
 */
export async function searchPeople(
	query: string,
	cache: Cache,
	source: WikidataSource,
	options: FetchOptions = {},
	limit = 5,
): Promise<Candidate[]> {
	const key = `search:${query.trim().toLowerCase().replace(/\s+/g, ' ')}`;
	let results: Candidate[];
	const cached = await cache.get(key);
	if (cached !== null) results = JSON.parse(cached);
	else {
		results = parseWikipediaSearch(await fetcher({ ...options, maxRequests: 2 }).json(wikipediaSearchUrl(query)));
		// Never remember "nothing found": it may have been a busy moment.
		if (results.length > 0) await cache.put(key, JSON.stringify(results));
	}
	return (await onlyPeople(results, source)).slice(0, limit);
}
