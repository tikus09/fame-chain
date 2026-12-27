// Tests for shared/engine.ts: one or more per rule. Section numbers refer to docs/GAME_RULES.md.
import { describe, expect, it } from 'vitest';
import { CATEGORIES, CONFIG, WILDCARDS, type Category, type WildcardId } from '../shared/config';
import {
	attack,
	buy,
	claimableCountries,
	clockLeft,
	computeResult,
	createGame,
	currentPlayerId,
	DEFAULT_SETTINGS,
	draw,
	drawCard,
	empireScore,
	getPlayer,
	largestChain,
	normalizeName,
	offerAlliance,
	peaceIsOver,
	pick,
	playWildcard,
	resolveCheck,
	shuffle,
	submitName,
	tick,
	answerSecondsLeft,
	type Ctx,
	type GameState,
	type MapData,
	type Outcome,
	type Settings,
} from '../shared/engine';
import realMap from '../public/assets/map/countries.json';

// ---------- Helpers ----------

/**
 * A small test map:   A — B — C — D      E — F (an island pair, joined to D by sea)
 *                     |
 *                     G
 */
const MAP: MapData = {
	codes: ['A', 'B', 'C', 'D', 'E', 'F', 'G'],
	neighbours: { A: ['B', 'G'], B: ['A', 'C'], C: ['B', 'D'], D: ['C', 'E'], E: ['D', 'F'], F: ['E'], G: ['A'] },
};
const REAL_MAP: MapData = { codes: realMap.countries.map((c) => c.code), neighbours: realMap.neighbours };

const T0 = 1_000_000;

/** Good-quality seeded randomness (mulberry32), for tests that need many random numbers. */
function seeded(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** Randomness from a fixed list of numbers (repeats the last one). */
function rngFrom(...values: number[]): () => number {
	let i = 0;
	return () => values[Math.min(i++, values.length - 1)];
}
/** A random number that draws this category (1.4: wildcard below 0.10, then 18% bands). */
const catR = (c: Category) => CONFIG.wildcardChance + CONFIG.categoryChance * CATEGORIES.indexOf(c) + 0.01;
/** Two random numbers that draw this wildcard. */
const wildR = (w: WildcardId) => [0.05, (WILDCARDS.indexOf(w) + 0.5) / WILDCARDS.length];

function ctx(now = T0, rng: () => number = rngFrom(catR('athletes')), map = MAP): Ctx {
	return { map, rng, now };
}

const PLAYERS = [
	{ name: 'Anna', colour: CONFIG.playerColours[0] },
	{ name: 'Ben', colour: CONFIG.playerColours[1] },
	{ name: 'Cleo', colour: CONFIG.playerColours[2] },
];

/** A new game. (rng 0.999 makes the shuffle keep the seat order, so tests read naturally.) */
function newGame(count = 2, settings: Partial<Settings> = {}): GameState {
	const { state, error } = createGame(PLAYERS.slice(0, count), { ...DEFAULT_SETTINGS, ...settings }, { rng: () => 0.999, now: T0 });
	if (!state) throw new Error(error?.message);
	return state;
}

/** Unwraps an outcome, failing the test if the action was refused. */
function ok(outcome: Outcome): GameState {
	if (outcome.error) throw new Error(`${outcome.error.code}: ${outcome.error.message}`);
	return outcome.state;
}

/** Plays a whole successful turn for the current player: draw a category, pick, name, accept. */
function claimTurn(state: GameState, country: string, person: string, now = T0): GameState {
	const id = currentPlayerId(state);
	let s = ok(draw(state, id, ctx(now)));
	s = ok(pick(s, id, country, ctx(now)));
	s = ok(submitName(s, id, person, ctx(now)));
	return ok(resolveCheck(s, id, true, ctx(now)));
}

/** Lets the short Back-Up pause after a failed claim run out (6.4). */
const afterPause = (s: GameState): GameState => (s.step.name === 'backup' ? tick(s, ctx(s.step.deadline)) : s);

/** A turn where the current player draws a wildcard (and so claims nothing). */
function wildcardTurn(state: GameState, w: WildcardId = 'spy', now = T0): GameState {
	return ok(draw(state, currentPlayerId(state), ctx(now, rngFrom(...wildR(w)))));
}

// ---------- 1. Setup ----------

describe('1.1–1.5 setup', () => {
	it('needs 2 to 5 players', () => {
		const settings = DEFAULT_SETTINGS;
		const c = { rng: Math.random, now: T0 };
		expect(createGame(PLAYERS.slice(0, 1), settings, c).error?.code).toBe('invalid-setup');
		expect(createGame(PLAYERS.slice(0, 2), settings, c).state).toBeDefined();
		const five = CONFIG.playerColours.map((colour, i) => ({ name: `P${i}`, colour }));
		expect(createGame(five, settings, c).state?.players).toHaveLength(5);
		expect(createGame([...five, { name: 'P6', colour: '#000' }], settings, c).error?.code).toBe('invalid-setup');
	});

	it('needs a name and a different colour and name for each player', () => {
		const c = { rng: Math.random, now: T0 };
		expect(createGame([{ name: ' ', colour: '#1' }, { name: 'B', colour: '#2' }], DEFAULT_SETTINGS, c).error).toBeDefined();
		expect(createGame([{ name: 'A', colour: '#1' }, { name: 'a', colour: '#2' }], DEFAULT_SETTINGS, c).error).toBeDefined();
		expect(createGame([{ name: 'A', colour: '#1' }, { name: 'B', colour: '#1' }], DEFAULT_SETTINGS, c).error).toBeDefined();
	});

	it('checks the room settings (section 10)', () => {
		const c = { rng: Math.random, now: T0 };
		expect(createGame(PLAYERS, { ...DEFAULT_SETTINGS, answerSeconds: 25 }, c).error).toBeDefined();
		expect(createGame(PLAYERS, { ...DEFAULT_SETTINGS, timeLimitMinutes: 0 }, c).error).toBeDefined();
		for (const answerSeconds of CONFIG.answerSecondsOptions) {
			expect(createGame(PLAYERS, { ...DEFAULT_SETTINGS, answerSeconds }, c).state).toBeDefined();
		}
	});

	it('starts with empty hands, names boxes and map', () => {
		const s = newGame(3);
		expect(s.players.map((p) => [p.hand, p.names, p.turnsTaken, p.fame])).toEqual([
			[[], [], 0, 0],
			[[], [], 0, 0],
			[[], [], 0, 0],
		]);
		expect(s.owners).toEqual({});
		expect(s.step).toEqual({ name: 'draw' });
	});

	it('1.5: picks the turn order at random, then goes around the table in that order', () => {
		const a = createGame(PLAYERS, DEFAULT_SETTINGS, { rng: rngFrom(0, 0), now: T0 }).state!;
		const b = createGame(PLAYERS, DEFAULT_SETTINGS, { rng: () => 0.999, now: T0 }).state!;
		expect(a.turnOrder).not.toEqual(b.turnOrder);
		expect([...a.turnOrder].sort()).toEqual(['p1', 'p2', 'p3']);

		let s = newGame(3);
		const order = [currentPlayerId(s)];
		for (let i = 0; i < 5; i++) {
			s = wildcardTurn(s);
			order.push(currentPlayerId(s));
		}
		expect(order).toEqual([...s.turnOrder, ...s.turnOrder]);
	});

	it('shuffle keeps every item exactly once', () => {
		const items = Array.from({ length: 50 }, (_, i) => i);
		expect([...shuffle(items, seeded(7))].sort((a, b) => a - b)).toEqual(items);
	});
});

// ---------- 1.4 The deck ----------

describe('1.4 the deck', () => {
	it('each category is 18% likely and a wildcard 10%', () => {
		const rng = seeded(12345);
		const counts: Record<string, number> = {};
		const N = 200_000;
		for (let i = 0; i < N; i++) {
			const card = drawCard(DEFAULT_SETTINGS, rng);
			const key = card.kind === 'wildcard' ? 'wildcard' : card.category;
			counts[key] = (counts[key] ?? 0) + 1;
		}
		for (const c of CATEGORIES) expect(counts[c] / N).toBeCloseTo(0.18, 2);
		expect(counts.wildcard / N).toBeCloseTo(0.1, 2);
	});

	it('maps the random number to the right card', () => {
		for (const c of CATEGORIES) expect(drawCard(DEFAULT_SETTINGS, rngFrom(catR(c)))).toEqual({ kind: 'category', category: c });
		for (const w of WILDCARDS) expect(drawCard(DEFAULT_SETTINGS, rngFrom(...wildR(w)))).toEqual({ kind: 'wildcard', wildcard: w });
		// The very top of the range is still the last category.
		expect(drawCard(DEFAULT_SETTINGS, rngFrom(0.9999999))).toEqual({ kind: 'category', category: 'fictional' });
	});

	it('section 10: with Friends & Family off, those cards are drawn again', () => {
		const off = { ...DEFAULT_SETTINGS, friendsFamily: false };
		expect(drawCard(off, rngFrom(catR('friends-family'), catR('celebrities')))).toEqual({ kind: 'category', category: 'celebrities' });
		const rng = seeded(99);
		for (let i = 0; i < 5000; i++) {
			const card = drawCard(off, rng);
			expect(card.kind === 'category' && card.category === 'friends-family').toBe(false);
		}
	});
});

// ---------- 2. Your turn ----------

describe('2.1 turn steps', () => {
	it('goes draw → pick → name → check → next player', () => {
		let s = newGame();
		const anna = currentPlayerId(s);
		s = ok(draw(s, anna, ctx(T0, rngFrom(catR('celebrities')))));
		expect(s.step).toEqual({ name: 'pick', category: 'celebrities' });
		s = ok(pick(s, anna, 'C', ctx()));
		expect(s.step).toMatchObject({ name: 'name', country: 'C', category: 'celebrities' });
		s = ok(submitName(s, anna, 'Famous Person', ctx()));
		expect(s.step).toMatchObject({ name: 'check', person: 'Famous Person' });
		s = ok(resolveCheck(s, anna, true, ctx()));
		expect(s.owners).toEqual({ C: anna });
		expect(currentPlayerId(s)).not.toBe(anna);
		expect(s.step).toEqual({ name: 'draw' });
		expect(s.turn).toBe(2);
	});

	it('refuses actions out of order', () => {
		const s = newGame();
		const id = currentPlayerId(s);
		expect(pick(s, id, 'A', ctx()).error?.code).toBe('wrong-step');
		expect(submitName(s, id, 'X', ctx()).error?.code).toBe('wrong-step');
		expect(resolveCheck(s, id, true, ctx()).error?.code).toBe('wrong-step');
		const drawn = ok(draw(s, id, ctx()));
		expect(draw(drawn, id, ctx()).error?.code).toBe('wrong-step');
	});

	it('only the player whose turn it is can act', () => {
		const s = newGame();
		const other = s.turnOrder[1];
		expect(draw(s, other, ctx()).error?.code).toBe('not-your-turn');
	});

	it('step 6: accepted — the country is yours and the name goes in your names box (1.6)', () => {
		let s = newGame();
		const id = currentPlayerId(s);
		s = claimTurn(s, 'B', 'Lionel Messi');
		expect(s.owners.B).toBe(id);
		expect(getPlayer(s, id).names).toEqual(['Lionel Messi']);
	});

	it('step 6: rejected — you get nothing and the country stays free', () => {
		let s = newGame();
		const id = currentPlayerId(s);
		s = ok(draw(s, id, ctx()));
		s = ok(pick(s, id, 'B', ctx()));
		s = ok(submitName(s, id, 'Nobody Famous', ctx()));
		s = ok(resolveCheck(s, id, false, ctx()));
		expect(s.owners).toEqual({});
		expect(getPlayer(s, id).names).toEqual([]);
		expect(s.log.at(-1)).toMatchObject({ type: 'failed', reason: 'rejected', country: 'B' });
		// The short Back-Up pause (6.4), then the next player's turn
		expect(s.step).toMatchObject({ name: 'backup', country: 'B', failedBy: id });
		expect(currentPlayerId(afterPause(s))).not.toBe(id);
	});

	it('step 4: you have 30 seconds to name a person; then you get nothing', () => {
		let s = newGame();
		const id = currentPlayerId(s);
		s = ok(draw(s, id, ctx()));
		s = ok(pick(s, id, 'B', ctx(T0)));
		expect(answerSecondsLeft(s, T0)).toBe(30);
		expect(answerSecondsLeft(s, T0 + 29_001)).toBe(1);
		// Still in time at 29.9 s
		expect(tick(s, ctx(T0 + 29_900)).step.name).toBe('name');
		// Time's up: the turn ends with nothing claimed
		const late = tick(s, ctx(T0 + 30_000));
		expect(late.owners).toEqual({});
		expect(late.step.name).toBe('backup');
		expect(currentPlayerId(afterPause(late))).not.toBe(id);
		expect(late.log).toContainEqual(expect.objectContaining({ type: 'failed', reason: 'time', country: 'B' }));
		// A name sent after the deadline is too late (it's the Back-Up pause now)
		expect(submitName(s, id, 'Too Late', ctx(T0 + 31_000)).error?.code).toBe('wrong-step');
	});

	it('section 10: the answer timer can be 20 or 45 seconds', () => {
		for (const seconds of [20, 45]) {
			let s = newGame(2, { answerSeconds: seconds });
			const id = currentPlayerId(s);
			s = ok(pick(ok(draw(s, id, ctx())), id, 'A', ctx(T0)));
			expect(tick(s, ctx(T0 + seconds * 1000 - 1)).step.name).toBe('name');
			expect(tick(s, ctx(T0 + seconds * 1000)).step.name).toBe('backup');
		}
	});

	it('the timer stops once the name is given (the check isn’t timed)', () => {
		let s = newGame();
		const id = currentPlayerId(s);
		s = ok(pick(ok(draw(s, id, ctx())), id, 'A', ctx(T0)));
		s = ok(submitName(s, id, 'Someone', ctx(T0 + 29_000)));
		s = tick(s, ctx(T0 + 120_000));
		expect(s.step.name).toBe('check');
		expect(ok(resolveCheck(s, id, true, ctx(T0 + 120_000))).owners.A).toBe(id);
	});
});

describe('2.2–2.3 drawing a wildcard', () => {
	it('goes into your hand and ends your turn: no country this turn', () => {
		let s = newGame();
		const id = currentPlayerId(s);
		s = wildcardTurn(s, 'passport');
		expect(getPlayer(s, id).hand).toEqual(['passport']);
		expect(s.owners).toEqual({});
		expect(currentPlayerId(s)).not.toBe(id);
		expect(getPlayer(s, id).turnsTaken).toBe(1);
	});

	it('has no hand limit', () => {
		let s = newGame();
		const id = currentPlayerId(s);
		for (let i = 0; i < 12; i++) {
			s = wildcardTurn(s, WILDCARDS[i % WILDCARDS.length]); // id
			s = wildcardTurn(s); // the other player
		}
		expect(getPlayer(s, id).hand).toHaveLength(12);
	});
});

describe('2.4 names already used', () => {
	it('a person can be named only once per game, by anyone', () => {
		let s = newGame();
		s = claimTurn(s, 'A', 'Lionel Messi');
		const ben = currentPlayerId(s);
		s = ok(pick(ok(draw(s, ben, ctx())), ben, 'D', ctx(T0)));
		const tried = submitName(s, ben, 'Lionel Messi', ctx(T0 + 1000));
		expect(tried.error?.code).toBe('name-used');
		expect(tried.error?.message).toContain('Anna');
	});

	it('warns you, and you can try another name while you have time left', () => {
		let s = newGame();
		s = claimTurn(s, 'A', 'Lionel Messi');
		const ben = currentPlayerId(s);
		s = ok(pick(ok(draw(s, ben, ctx())), ben, 'D', ctx(T0)));
		const tried = submitName(s, ben, 'lionel messi', ctx(T0 + 5000));
		expect(tried.error?.code).toBe('name-used');
		expect(tried.state.step.name).toBe('name'); // still naming, same deadline
		s = ok(submitName(tried.state, ben, 'Cristiano Ronaldo', ctx(T0 + 10_000)));
		expect(s.step).toMatchObject({ name: 'check', person: 'Cristiano Ronaldo' });
	});

	it('ignores capitals, accents, punctuation and extra spaces', () => {
		expect(normalizeName('  Lionél   MESSI. ')).toBe(normalizeName('lionel messi'));
		expect(normalizeName('Zoë Saldaña')).toBe('zoe saldana');
		expect(normalizeName('J.K. Rowling')).toBe(normalizeName('J K Rowling'));
		expect(normalizeName('Ада Лавлейс')).toBe('ада лавлеис'); // other alphabets are kept
	});

	it('only accepted names count as used: a rejected name can be tried again', () => {
		let s = newGame();
		const anna = currentPlayerId(s);
		s = ok(pick(ok(draw(s, anna, ctx())), anna, 'A', ctx()));
		s = afterPause(ok(resolveCheck(ok(submitName(s, anna, 'Dual National', ctx())), anna, false, ctx())));
		const ben = currentPlayerId(s);
		s = ok(pick(ok(draw(s, ben, ctx())), ben, 'D', ctx()));
		expect(submitName(s, ben, 'Dual National', ctx()).error).toBeUndefined();
	});

	it('an empty name is refused', () => {
		let s = newGame();
		const id = currentPlayerId(s);
		s = ok(pick(ok(draw(s, id, ctx())), id, 'A', ctx()));
		expect(submitName(s, id, '   ', ctx()).error?.code).toBe('name-empty');
	});
});

describe('2.5 after a failed claim', () => {
	it('the country stays free and the next player may try it if it’s a legal pick for them', () => {
		let s = newGame();
		s = claimTurn(s, 'A', 'P1'); // Anna owns A
		s = claimTurn(s, 'C', 'P2'); // Ben owns C
		const anna = currentPlayerId(s);
		// Anna tries B (next to her A) and fails
		s = ok(pick(ok(draw(s, anna, ctx())), anna, 'B', ctx()));
		s = afterPause(ok(resolveCheck(ok(submitName(s, anna, 'Wrong', ctx())), anna, false, ctx())));
		expect(s.lastFailed).toEqual({ country: 'B', player: anna });
		// Ben (owns C, next to B) draws as usual and may go for B straight away
		const ben = currentPlayerId(s);
		s = ok(draw(s, ben, ctx()));
		expect(claimableCountries(s, ben, MAP)).toContain('B');
		s = ok(pick(s, ben, 'B', ctx()));
		expect(s.lastFailed).toBeNull();
	});

	it('but not if it isn’t next to their empire', () => {
		let s = newGame();
		s = claimTurn(s, 'A', 'P1'); // Anna owns A
		s = claimTurn(s, 'E', 'P2'); // Ben owns E
		const anna = currentPlayerId(s);
		s = ok(pick(ok(draw(s, anna, ctx())), anna, 'G', ctx()));
		s = afterPause(tick(s, ctx(T0 + 60_000))); // Anna runs out of time on G
		const ben = currentPlayerId(s);
		s = ok(draw(s, ben, ctx(T0 + 70_000)));
		expect(pick(s, ben, 'G', ctx(T0 + 70_000)).error?.code).toBe('country-not-allowed');
	});
});

// ---------- 4. The map and expanding ----------

describe('4.2–4.4 picking a country', () => {
	it('4.2: your first country can be anywhere', () => {
		const s = ok(draw(newGame(), 'p1', ctx()));
		const id = currentPlayerId(s);
		expect(claimableCountries(s, id, MAP).sort()).toEqual(MAP.codes);
		for (const code of MAP.codes) expect(pick(s, id, code, ctx()).error).toBeUndefined();
	});

	it('4.3: after that, only countries next to one you own', () => {
		let s = newGame();
		const anna = currentPlayerId(s);
		s = claimTurn(s, 'B', 'P1');
		s = wildcardTurn(s); // Ben
		s = ok(draw(s, anna, ctx()));
		expect(claimableCountries(s, anna, MAP).sort()).toEqual(['A', 'C']);
		expect(pick(s, anna, 'E', ctx()).error).toMatchObject({ code: 'country-not-allowed', message: expect.stringContaining('next to') });
		expect(pick(s, anna, 'C', ctx()).error).toBeUndefined();
	});

	it('4.3: grows with your empire (neighbours of every country you own)', () => {
		let s = newGame();
		const anna = currentPlayerId(s);
		s = claimTurn(s, 'B', 'P1');
		s = wildcardTurn(s);
		s = claimTurn(s, 'C', 'P2');
		s = wildcardTurn(s);
		expect(claimableCountries(s, anna, MAP).sort()).toEqual(['A', 'D']);
	});

	it('4.4–4.5: sea routes and territories count as "next to" (real map: Iceland has no land borders)', () => {
		const c = ctx(T0, rngFrom(catR('athletes')), REAL_MAP);
		let s = newGame();
		const id = currentPlayerId(s);
		s = ok(pick(ok(draw(s, id, c)), id, 'ISL', c));
		s = ok(resolveCheck(ok(submitName(s, id, 'P', c)), id, true, c));
		const links = realMap.links.filter((l) => l.a === 'ISL' || l.b === 'ISL');
		const other = (l: { a: string; b: string }) => (l.a === 'ISL' ? l.b : l.a);
		expect(links.some((l) => l.by === 'land')).toBe(false);
		expect(links.filter((l) => l.by === 'sea').map(other).sort()).toEqual(['IRL', 'NOR', 'SCT']);
		// Denmark, through Greenland and the Faroe Islands (4.5)
		expect(links.filter((l) => l.by === 'territory').map(other)).toEqual(['DNK']);
		expect(claimableCountries(s, id, REAL_MAP).sort()).toEqual(links.map(other).sort());
	});

	it('you can’t pick a country someone owns, or one that isn’t on the map', () => {
		let s = newGame();
		s = claimTurn(s, 'B', 'P1');
		const ben = currentPlayerId(s);
		s = ok(draw(s, ben, ctx()));
		expect(pick(s, ben, 'B', ctx()).error).toMatchObject({ code: 'country-not-allowed', message: expect.stringContaining('taken') });
		expect(pick(s, ben, 'ZZZ', ctx()).error?.code).toBe('country-not-allowed');
	});

	it('section 10: with free placement on, any free country', () => {
		let s = newGame(2, { freePlacement: true });
		const anna = currentPlayerId(s);
		s = claimTurn(s, 'A', 'P1');
		s = wildcardTurn(s);
		expect(claimableCountries(s, anna, MAP).sort()).toEqual(['B', 'C', 'D', 'E', 'F', 'G']);
	});

	it('4.8 (Phase 3): boxed in — you still draw; with a category card your turn passes', () => {
		let s = newGame();
		const anna = currentPlayerId(s);
		s = claimTurn(s, 'G', 'P1'); // Anna: G (only neighbour: A)
		s = claimTurn(s, 'A', 'P2'); // Ben takes A: Anna is boxed in
		expect(claimableCountries(s, anna, MAP)).toEqual([]);
		s = ok(draw(s, anna, ctx()));
		expect(s.log.findLast((e) => e.type === 'boxed-in')).toMatchObject({ type: 'boxed-in', player: anna });
		expect(currentPlayerId(s)).not.toBe(anna);
		expect(getPlayer(s, anna).turnsTaken).toBe(2);
	});

	it('4.8 (Phase 3): a boxed-in player who draws a wildcard keeps it as usual', () => {
		let s = newGame();
		const anna = currentPlayerId(s);
		s = claimTurn(s, 'G', 'P1');
		s = claimTurn(s, 'A', 'P2');
		s = wildcardTurn(s, 'navy');
		expect(getPlayer(s, anna).hand).toEqual(['navy']);
		expect(s.log.some((e) => e.type === 'boxed-in')).toBe(false);
	});

	it('when every country is taken, players keep taking (boxed-in) turns until the time runs out (5.4)', () => {
		const tiny: MapData = { codes: ['A', 'B'], neighbours: { A: ['B'], B: ['A'] } };
		const c = (now = T0) => ctx(now, rngFrom(catR('athletes')), tiny);
		let s = newGame();
		for (const code of ['A', 'B']) {
			const id = currentPlayerId(s);
			s = ok(resolveCheck(ok(submitName(ok(pick(ok(draw(s, id, c())), id, code, c())), id, code, c())), id, true, c()));
		}
		const id = currentPlayerId(s);
		s = ok(draw(s, id, c()));
		expect(s.step.name).toBe('draw');
		expect(s.result).toBeNull();
	});
});

describe('4.7 chains', () => {
	it('is the largest group of connected countries', () => {
		expect(largestChain([], MAP)).toBe(0);
		expect(largestChain(['A'], MAP)).toBe(1);
		expect(largestChain(['A', 'B', 'C', 'F'], MAP)).toBe(3);
		expect(largestChain(['A', 'G', 'E', 'F', 'D'], MAP)).toBe(3);
		expect(largestChain(MAP.codes, MAP)).toBe(7);
	});
});

// ---------- 5. Winning (Slow-paced) ----------

describe('5 game clock and winning', () => {
	it('the clock is 1 hour by default, and the host can change it', () => {
		expect(newGame().endsAt - T0).toBe(60 * 60_000);
		expect(newGame(2, { timeLimitMinutes: 30 }).endsAt - T0).toBe(30 * 60_000);
		expect(clockLeft(newGame(), T0 + 60_000)).toBe(59 * 60_000);
		expect(clockLeft(newGame(), T0 + 99 * 60_000)).toBe(0);
	});

	it('5.4: when time runs out, the turn being played is finished, then the scores are counted', () => {
		let s = newGame(2, { timeLimitMinutes: 1 });
		const anna = currentPlayerId(s);
		s = ok(draw(s, anna, ctx(T0 + 50_000)));
		s = ok(pick(s, anna, 'B', ctx(T0 + 55_000)));
		// Time runs out while Anna is naming: the game isn't over yet
		s = tick(s, ctx(T0 + 61_000));
		expect(s.timeUp).toBe(true);
		expect(s.step.name).toBe('name');
		s = ok(submitName(s, anna, 'Last Name', ctx(T0 + 62_000)));
		s = ok(resolveCheck(s, anna, true, ctx(T0 + 63_000)));
		// Her claim counts, then the game ends
		expect(s.step).toEqual({ name: 'over' });
		expect(s.owners.B).toBe(anna);
		expect(s.result?.winners).toEqual([anna]);
		expect(s.log.at(-1)).toMatchObject({ type: 'game-over', winners: [anna] });
	});

	it('5.4: if time runs out between turns, the next turn is still played to the end', () => {
		let s = newGame(2, { timeLimitMinutes: 1 });
		s = claimTurn(s, 'A', 'P1', T0 + 10_000);
		const ben = currentPlayerId(s);
		s = tick(s, ctx(T0 + 70_000));
		expect(s.timeUp).toBe(true);
		expect(s.step.name).toBe('draw');
		s = claimTurn(s, 'D', 'P2', T0 + 71_000);
		expect(s.step.name).toBe('over');
		expect(s.owners.D).toBe(ben);
	});

	it('5.4: running out of answer time on the last turn also ends the game', () => {
		let s = newGame(2, { timeLimitMinutes: 1 });
		const anna = currentPlayerId(s);
		s = ok(pick(ok(draw(s, anna, ctx(T0 + 50_000))), anna, 'B', ctx(T0 + 50_000)));
		s = afterPause(tick(s, ctx(T0 + 90_000)));
		expect(s.step.name).toBe('over');
		expect(s.owners).toEqual({});
	});

	it('nothing can be done after the game is over', () => {
		let s = newGame(2, { timeLimitMinutes: 1 });
		s = tick(s, ctx(T0 + 61_000));
		s = wildcardTurn(s, 'spy', T0 + 61_000);
		expect(s.step.name).toBe('over');
		expect(draw(s, currentPlayerId(s), ctx(T0 + 62_000)).error?.code).toBe('game-over');
	});

	it('the biggest empire wins (5.3, 1 point per country for now)', () => {
		let s = newGame(3);
		const [first, second] = s.turnOrder;
		s = claimTurn(s, 'A', 'n1'); // first: A
		s = claimTurn(s, 'D', 'n2'); // second: D
		s = wildcardTurn(s); // third: nothing
		s = claimTurn(s, 'B', 'n3'); // first: A, B
		const result = computeResult(s, MAP);
		expect(result.winners).toEqual([first]);
		expect(result.standings.map((r) => [r.player, r.score])).toEqual([
			[first, 2],
			[second, 1],
			[s.turnOrder[2], 0],
		]);
	});

	it('5.5: a tie on score goes to the longer chain', () => {
		let s = newGame(2);
		const [first, second] = s.turnOrder;
		s = claimTurn(s, 'A', 'n1');
		s = claimTurn(s, 'D', 'n2');
		s = claimTurn(s, 'B', 'n3'); // first: A–B (chain 2)
		s = ok(draw(s, second, ctx(T0, rngFrom(catR('athletes')))));
		s = ok(resolveCheck(ok(submitName(ok(pick(s, second, 'E', ctx())), second, 'n4', ctx())), second, true, ctx())); // second: D–E (chain 2)
		s = claimTurn(s, 'G', 'n5'); // first: G–A–B (3)
		s = claimTurn(s, 'F', 'n6'); // second: D–E–F (3)
		// Both have 3 countries in a chain of 3: equal
		expect(computeResult(s, MAP).winners.sort()).toEqual([first, second].sort());
		// Same score (3 each), but first's chain is A–B–C (3) and second's is G + E–F (2): first wins
		const tieOnScore: GameState = { ...s, owners: { A: first, B: first, C: first, E: second, G: second, F: second } };
		expect(computeResult(tieOnScore, MAP).winners).toEqual([first]);
	});

	it('5.5: tied on score and chain too: they share the win', () => {
		const s = newGame(3);
		const [a, b, c] = s.turnOrder;
		const shared: GameState = { ...s, owners: { A: a, G: a, D: b, E: b, C: c } };
		expect(computeResult(shared, MAP).winners.sort()).toEqual([a, b].sort());
	});
});

describe('5.3 Empire Score (stars and continents, ready for when the lists arrive)', () => {
	it('counts 1 per country, 2 for starred ones, plus whole-continent bonuses', () => {
		expect(empireScore(['A', 'B', 'C'])).toBe(3);
		expect(empireScore(['A', 'B', 'C'], ['B'], {})).toBe(4);
		const continents = { A: 'europe', B: 'europe', C: 'asia' } as const;
		expect(empireScore(['A', 'B'], [], continents)).toBe(2 + CONFIG.continentBonus.europe);
		expect(empireScore(['A', 'C'], [], continents)).toBe(2 + CONFIG.continentBonus.asia);
		expect(empireScore(['A'], [], continents)).toBe(1);
	});
});

// ---------- 7.1 Peace period, and the stubs ----------

describe('7.1 peace period', () => {
	it('nobody can attack until every player has had 4 turns', () => {
		let s = newGame(3);
		for (let turn = 0; turn < 3 * 4 - 1; turn++) {
			expect(peaceIsOver(s)).toBe(false);
			expect(attack(s, currentPlayerId(s), 'A', ctx()).error?.code).toBe('peace-period');
			s = wildcardTurn(s);
		}
		// 11 turns played: the last player has had only 3
		expect(peaceIsOver(s)).toBe(false);
		s = wildcardTurn(s);
		expect(peaceIsOver(s)).toBe(true);
		// After the peace period, an attack needs a country next to yours (none here: nobody owns anything)
		expect(attack(s, currentPlayerId(s), 'A', ctx()).error?.code).toBe('cannot-attack');
	});

	it('every kind of turn counts: claims, failures, wildcards and boxed-in turns', () => {
		let s = newGame(2);
		const anna = currentPlayerId(s);
		s = claimTurn(s, 'G', 'P1'); // anna: claim
		s = claimTurn(s, 'A', 'P2'); // ben: claim (anna is now boxed in)
		s = ok(draw(s, anna, ctx())); // anna: boxed in
		s = wildcardTurn(s); // ben: wildcard
		s = wildcardTurn(s); // anna: wildcard
		const ben = currentPlayerId(s);
		s = ok(pick(ok(draw(s, ben, ctx())), ben, 'B', ctx()));
		s = afterPause(tick(s, ctx(T0 + 60_000))); // ben: time out
		expect(getPlayer(s, anna).turnsTaken).toBe(3);
		expect(getPlayer(s, ben).turnsTaken).toBe(3);
	});
});

describe('stubs for later phases', () => {
	it('wildcards from later phases can’t be played yet', () => {
		let s = newGame();
		const anna = currentPlayerId(s);
		s = wildcardTurn(s, 'alliance');
		s = wildcardTurn(s);
		expect(playWildcard(s, anna, 'alliance', ctx()).error?.code).toBe('not-implemented');
		expect(playWildcard(s, anna, 'betrayal', ctx()).error?.message).toMatch(/don’t have/);
	});

	it('alliances answer "not yet" (Phase 7c); everyone starts with no Fame', () => {
		const s = newGame();
		const id = currentPlayerId(s);
		expect(buy(s, id, 're-roll', ctx()).error?.code).toBe('cannot-buy');
		expect(offerAlliance(s, id, s.turnOrder[1], ctx()).error?.code).toBe('not-implemented');
		expect(s.players.every((p) => p.fame === 0)).toBe(true);
	});
});

describe('actions never change the old state', () => {
	it('returns new objects', () => {
		const s = newGame();
		const before = JSON.stringify(s);
		const id = currentPlayerId(s);
		const drawn = ok(draw(s, id, ctx()));
		ok(pick(drawn, id, 'A', ctx()));
		expect(JSON.stringify(s)).toBe(before);
	});
});
