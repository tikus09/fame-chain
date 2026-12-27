// Wildcards (rulebook section 6), Phase 6a: KnowItAll, Passport, Double Trouble, Back-Up.
// Owner decisions: a wildcard drawn under Passport or Double Trouble goes to your hand and
// you draw again; Double Trouble's second claim happens even if the first fails; KnowItAll
// may choose any of the five categories; after every failed claim everyone sees a short
// Back-Up pause (CONFIG.backUpSeconds), the first player to play Back-Up gets the try.
import { describe, expect, it } from 'vitest';
import { CATEGORIES, CONFIG, WILDCARDS, type Category, type WildcardId } from '../shared/config';
import {
	answerSecondsLeft,
	canPlayWildcard,
	chooseCategory,
	claimableCountries,
	createGame,
	currentPlayerId,
	DEFAULT_SETTINGS,
	draw,
	getPlayer,
	pauseAnswer,
	pick,
	playWildcard,
	resolveCheck,
	resumeAnswer,
	submitName,
	tick,
	viewFor,
	type Ctx,
	type GameState,
	type MapData,
	type Outcome,
	type Settings,
} from '../shared/engine';

/** A — B — C — D — E — F,  plus G next to A (as in the engine tests). */
const MAP: MapData = {
	codes: ['A', 'B', 'C', 'D', 'E', 'F', 'G'],
	neighbours: { A: ['B', 'G'], B: ['A', 'C'], C: ['B', 'D'], D: ['C', 'E'], E: ['D', 'F'], F: ['E'], G: ['A'] },
};
const T0 = 2_000_000;
const catR = (c: Category) => CONFIG.wildcardChance + CONFIG.categoryChance * CATEGORIES.indexOf(c) + 0.01;
const wildR = (w: WildcardId) => [0.05, (WILDCARDS.indexOf(w) + 0.5) / WILDCARDS.length];
function rngFrom(...values: number[]): () => number {
	let i = 0;
	return () => values[Math.min(i++, values.length - 1)];
}
const ctx = (now = T0, rng: () => number = rngFrom(catR('athletes'))): Ctx => ({ map: MAP, rng, now });

function newGame(count = 2, settings: Partial<Settings> = {}): GameState {
	const players = [
		{ name: 'Anna', colour: '#1' },
		{ name: 'Ben', colour: '#2' },
		{ name: 'Cleo', colour: '#3' },
	].slice(0, count);
	return createGame(players, { ...DEFAULT_SETTINGS, ...settings }, { rng: () => 0.999, now: T0 }).state!;
}
function ok(o: Outcome): GameState {
	if (o.error) throw new Error(`${o.error.code}: ${o.error.message}`);
	return o.state;
}
/** Gives a player wildcards (as if they had drawn them earlier). */
function give(s: GameState, playerId: string, ...cards: WildcardId[]): GameState {
	return { ...s, players: s.players.map((p) => (p.id === playerId ? { ...p, hand: [...p.hand, ...cards] } : p)) };
}
/** The current player claims `country` (draw → pick → name → accept). */
function claim(s: GameState, country: string, person: string, now = T0): GameState {
	const id = currentPlayerId(s);
	s = ok(draw(s, id, ctx(now)));
	s = ok(pick(s, id, country, ctx(now)));
	s = ok(submitName(s, id, person, ctx(now)));
	return ok(resolveCheck(s, id, true, ctx(now)));
}
/** The current player tries `country` and is rejected: the Back-Up pause starts. */
function failClaim(s: GameState, country: string, now = T0): GameState {
	const id = currentPlayerId(s);
	s = ok(draw(s, id, ctx(now)));
	s = ok(pick(s, id, country, ctx(now)));
	s = ok(submitName(s, id, 'Wrong Person', ctx(now)));
	return ok(resolveCheck(s, id, false, ctx(now)));
}
const afterPause = (s: GameState) => (s.step.name === 'backup' ? tick(s, ctx(s.step.deadline)) : s);
const hand = (s: GameState, id: string) => getPlayer(s, id).hand;
const can = (s: GameState, id: string, w: WildcardId, now = T0) => canPlayWildcard(s, id, w, MAP, now);

/** Anna owns A, Ben owns E; Anna's turn. */
function twoEmpires(): GameState {
	let s = newGame();
	s = claim(s, 'A', 'P1');
	s = claim(s, 'E', 'P2');
	return s;
}

// ---------- Playing wildcards in general (6.1–6.3) ----------

describe('6.1–6.3 playing a wildcard', () => {
	it('a “changes your turn” card is played at the start of your turn, before you draw', () => {
		const s = give(twoEmpires(), 'p1', 'passport');
		expect(can(s, 'p1', 'passport')).toBeNull();
		const drawn = ok(draw(s, 'p1', ctx()));
		expect(can(drawn, 'p1', 'passport')).toMatch(/before you draw/);
		expect(playWildcard(drawn, 'p1', 'passport', ctx()).error?.code).toBe('cannot-play');
	});

	it('not on someone else’s turn', () => {
		const s = give(twoEmpires(), 'p2', 'passport');
		expect(can(s, 'p2', 'passport')).toMatch(/your own turn/);
		expect(playWildcard(s, 'p2', 'passport', ctx()).error?.code).toBe('cannot-play');
	});

	it('only one wildcard per turn', () => {
		let s = give(twoEmpires(), 'p1', 'passport', 'double-trouble');
		s = ok(playWildcard(s, 'p1', 'passport', ctx()));
		expect(can(s, 'p1', 'double-trouble')).toMatch(/already played/);
	});

	it('only a card you hold', () => {
		const s = twoEmpires();
		expect(can(s, 'p1', 'passport')).toMatch(/don’t have/);
	});

	it('after it’s played it is discarded (6.3), and everyone sees which card it was (2.6)', () => {
		let s = give(twoEmpires(), 'p1', 'passport', 'passport');
		s = ok(playWildcard(s, 'p1', 'passport', ctx()));
		expect(hand(s, 'p1')).toEqual(['passport']); // one copy used
		expect(s.log.at(-1)).toMatchObject({ type: 'played', player: 'p1', wildcard: 'passport' });
		// Ben sees the played card, but not the one still in Anna's hand
		const ben = viewFor(s, 'p2');
		expect(ben.log.at(-1)).toMatchObject({ type: 'played', wildcard: 'passport' });
		expect(ben.players[0]).toMatchObject({ hand: null, handSize: 1 });
	});

	it('wildcards from later phases have no Play yet', () => {
		const s = give(twoEmpires(), 'p1', 'alliance');
		expect(can(s, 'p1', 'alliance')).toMatch(/later phase/);
		expect(playWildcard(s, 'p1', 'alliance', ctx()).error?.code).toBe('not-implemented');
	});
});

// ---------- KnowItAll ----------

describe('KnowItAll: don’t draw; name a person from any category you choose', () => {
	it('you choose the category instead of drawing, then claim as usual', () => {
		let s = give(twoEmpires(), 'p1', 'knowitall');
		s = ok(playWildcard(s, 'p1', 'knowitall', ctx()));
		expect(s.step).toEqual({ name: 'choose' });
		expect(draw(s, 'p1', ctx()).error?.code).toBe('wrong-step'); // no drawing
		s = ok(chooseCategory(s, 'p1', 'fictional', ctx()));
		expect(s.step).toEqual({ name: 'pick', category: 'fictional' });
		expect(s.log.at(-1)).toMatchObject({ type: 'chose', category: 'fictional' });
		// The country still has to be next to your empire
		expect(claimableCountries(s, 'p1', MAP).sort()).toEqual(['B', 'G']);
		expect(pick(s, 'p1', 'C', ctx()).error?.code).toBe('country-not-allowed');
		s = ok(pick(s, 'p1', 'B', ctx()));
		s = ok(resolveCheck(ok(submitName(s, 'p1', 'Sherlock Holmes', ctx())), 'p1', true, ctx()));
		expect(s.owners.B).toBe('p1');
		expect(s.log).toContainEqual(expect.objectContaining({ type: 'claimed', category: 'fictional' }));
		expect(currentPlayerId(s)).toBe('p2');
	});

	it('any of the five categories, Friends & Family too (owner’s decision)', () => {
		for (const category of CATEGORIES) {
			const s = ok(playWildcard(give(twoEmpires(), 'p1', 'knowitall'), 'p1', 'knowitall', ctx()));
			expect(chooseCategory(s, 'p1', category, ctx()).error, category).toBeUndefined();
		}
	});

	it('but not Friends & Family when the room has it switched off', () => {
		let s = give(newGame(2, { friendsFamily: false }), 'p1', 'knowitall');
		s = ok(playWildcard(s, 'p1', 'knowitall', ctx()));
		expect(chooseCategory(s, 'p1', 'friends-family', ctx()).error?.message).toMatch(/switched off/);
	});

	it('only the player who played it chooses, and only a real category', () => {
		const s = ok(playWildcard(give(twoEmpires(), 'p1', 'knowitall'), 'p1', 'knowitall', ctx()));
		expect(chooseCategory(s, 'p2', 'athletes', ctx()).error?.code).toBe('not-your-turn');
		expect(chooseCategory(s, 'p1', 'cooking' as Category, ctx()).error).toBeDefined();
	});

	it('can’t be played when you’re boxed in (you still have to claim next to your empire)', () => {
		let s = newGame();
		s = claim(s, 'G', 'P1'); // Anna: G (only neighbour A)
		s = claim(s, 'A', 'P2'); // Ben takes A: Anna is boxed in
		s = give(s, 'p1', 'knowitall');
		expect(can(s, 'p1', 'knowitall')).toMatch(/no free country/);
	});
});

// ---------- Passport ----------

describe('Passport: claim a free country anywhere on the map', () => {
	it('you draw as usual, then may pick any free country, starting a new part of your empire', () => {
		let s = give(twoEmpires(), 'p1', 'passport');
		s = ok(playWildcard(s, 'p1', 'passport', ctx()));
		s = ok(draw(s, 'p1', ctx()));
		expect(claimableCountries(s, 'p1', MAP).sort()).toEqual(['B', 'C', 'D', 'F', 'G']);
		s = ok(pick(s, 'p1', 'D', ctx())); // not next to A
		s = ok(resolveCheck(ok(submitName(s, 'p1', 'Far Away', ctx())), 'p1', true, ctx()));
		expect(s.owners.D).toBe('p1');
	});

	it('only for that turn: next time it’s next to your empire again', () => {
		let s = give(twoEmpires(), 'p1', 'passport');
		s = ok(playWildcard(s, 'p1', 'passport', ctx()));
		s = claim(s, 'C', 'Far Away'); // Anna: A + C (C via Passport)
		expect(claimableCountries(s, 'p2', MAP).sort()).toEqual(['D', 'F']); // Ben isn't affected
		s = claim(s, 'F', 'Ben 2');
		expect(claimableCountries(s, 'p1', MAP).sort()).toEqual(['B', 'D', 'G']);
	});

	it('drawing a wildcard keeps it, and you draw again (owner’s decision)', () => {
		let s = give(twoEmpires(), 'p1', 'passport');
		s = ok(playWildcard(s, 'p1', 'passport', ctx()));
		s = ok(draw(s, 'p1', ctx(T0, rngFrom(...wildR('spy')))));
		expect(hand(s, 'p1')).toEqual(['spy']);
		expect(currentPlayerId(s)).toBe('p1');
		expect(s.step).toEqual({ name: 'draw' });
		s = ok(draw(s, 'p1', ctx()));
		expect(claimableCountries(s, 'p1', MAP)).toContain('D'); // still anywhere
	});

	it('helps a boxed-in player', () => {
		let s = newGame();
		s = claim(s, 'G', 'P1');
		s = claim(s, 'A', 'P2'); // Anna (G) is boxed in
		s = give(s, 'p1', 'passport');
		expect(can(s, 'p1', 'passport')).toBeNull();
		s = ok(playWildcard(s, 'p1', 'passport', ctx()));
		s = ok(draw(s, 'p1', ctx()));
		expect(s.step.name).toBe('pick');
	});

	it('can’t be played when no country is free', () => {
		const tiny: MapData = { codes: ['A', 'B'], neighbours: { A: ['B'], B: ['A'] } };
		let s = newGame();
		s = { ...s, owners: { A: 'p1', B: 'p2' } };
		s = give(s, 'p1', 'passport');
		expect(canPlayWildcard(s, 'p1', 'passport', tiny, T0)).toMatch(/no free countries/);
	});
});

// ---------- Double Trouble ----------

describe('Double Trouble: draw twice and claim two countries this turn, one after the other', () => {
	it('two claims, and the second can be next to the first new country', () => {
		let s = give(twoEmpires(), 'p1', 'double-trouble');
		s = ok(playWildcard(s, 'p1', 'double-trouble', ctx()));
		s = claim(s, 'B', 'First');
		expect(currentPlayerId(s)).toBe('p1');
		expect(s.step).toEqual({ name: 'draw' });
		expect(claimableCountries(s, 'p1', MAP)).toContain('C'); // next to B, just claimed
		s = claim(s, 'C', 'Second');
		expect([s.owners.B, s.owners.C]).toEqual(['p1', 'p1']);
		expect(currentPlayerId(s)).toBe('p2');
		expect(getPlayer(s, 'p1').turnsTaken).toBe(2); // still one turn
	});

	it('if the first claim fails you still get the second (owner’s decision)', () => {
		let s = give(twoEmpires(), 'p1', 'double-trouble');
		s = ok(playWildcard(s, 'p1', 'double-trouble', ctx()));
		s = failClaim(s, 'B');
		expect(s.step.name).toBe('backup'); // the short Back-Up pause first
		s = afterPause(s);
		expect(currentPlayerId(s)).toBe('p1');
		expect(s.step).toEqual({ name: 'draw' });
		s = claim(s, 'G', 'Second');
		expect(s.owners.G).toBe('p1');
		expect(currentPlayerId(s)).toBe('p2');
	});

	it('a drawn wildcard goes to your hand and you draw again (owner’s decision)', () => {
		let s = give(twoEmpires(), 'p1', 'double-trouble');
		s = ok(playWildcard(s, 'p1', 'double-trouble', ctx()));
		s = ok(draw(s, 'p1', ctx(T0, rngFrom(...wildR('shield')))));
		expect(hand(s, 'p1')).toEqual(['shield']);
		expect(s.step).toEqual({ name: 'draw' });
		s = claim(s, 'B', 'First');
		s = claim(s, 'C', 'Second');
		expect(currentPlayerId(s)).toBe('p2');
	});

	it('no second wildcard during the second draw', () => {
		let s = give(twoEmpires(), 'p1', 'double-trouble', 'passport');
		s = ok(playWildcard(s, 'p1', 'double-trouble', ctx()));
		s = claim(s, 'B', 'First');
		expect(can(s, 'p1', 'passport')).toMatch(/already played/);
	});

	it('boxed in after the first claim: the second claim passes', () => {
		let s = newGame();
		s = claim(s, 'G', 'P1'); // Anna: G
		s = claim(s, 'B', 'P2'); // Ben: B
		s = give(s, 'p1', 'double-trouble');
		s = ok(playWildcard(s, 'p1', 'double-trouble', ctx()));
		s = claim(s, 'A', 'First'); // Anna: G, A. Neighbours of both are taken now.
		s = ok(draw(s, 'p1', ctx()));
		expect(s.log).toContainEqual(expect.objectContaining({ type: 'boxed-in', player: 'p1' }));
		expect(currentPlayerId(s)).toBe('p2');
	});

	it('can’t be played when you’re boxed in', () => {
		let s = newGame();
		s = claim(s, 'G', 'P1');
		s = claim(s, 'A', 'P2');
		s = give(s, 'p1', 'double-trouble');
		expect(can(s, 'p1', 'double-trouble')).toMatch(/no free country/);
	});
});

// ---------- Back-Up ----------

describe('Back-Up (Anytime): when another player fails to claim a country, one try at it', () => {
	it('after every failed claim there’s a short pause for everyone, even if nobody holds Back-Up', () => {
		const s = failClaim(twoEmpires(), 'B');
		expect(s.step).toEqual({ name: 'backup', category: 'athletes', country: 'B', failedBy: 'p1', deadline: T0 + CONFIG.backUpSeconds * 1000 });
		expect(tick(s, ctx(T0 + CONFIG.backUpSeconds * 1000 - 1)).step.name).toBe('backup');
		const after = tick(s, ctx(T0 + CONFIG.backUpSeconds * 1000));
		expect(currentPlayerId(after)).toBe('p2');
		expect(after.step).toEqual({ name: 'draw' });
	});

	it('the pause also follows running out of time', () => {
		let s = twoEmpires();
		s = ok(pick(ok(draw(s, 'p1', ctx())), 'p1', 'B', ctx(T0)));
		s = tick(s, ctx(T0 + 30_000));
		expect(s.step).toMatchObject({ name: 'backup', country: 'B', failedBy: 'p1' });
	});

	it('another player plays it: one try at the same country and category, even if it isn’t next to theirs', () => {
		let s = give(twoEmpires(), 'p2', 'back-up'); // Ben owns E, far from B
		s = failClaim(s, 'B');
		expect(can(s, 'p2', 'back-up')).toBeNull();
		s = ok(playWildcard(s, 'p2', 'back-up', ctx(T0 + 2000)));
		expect(s.step).toEqual({ name: 'name', category: 'athletes', country: 'B', deadline: T0 + 2000 + 30_000, actor: 'p2', purpose: 'backup' });
		expect(currentPlayerId(s)).toBe('p1'); // still Anna's turn
		expect(submitName(s, 'p1', 'Anna Again', ctx()).error?.code).toBe('not-your-turn');
		s = ok(submitName(s, 'p2', 'Ben Backup', ctx(T0 + 3000)));
		s = ok(resolveCheck(s, 'p2', true, ctx(T0 + 4000)));
		expect(s.owners.B).toBe('p2');
		expect(getPlayer(s, 'p2').names).toEqual(['P2', 'Ben Backup']);
		// Then play goes on as usual: it's the next player's (Ben's) normal turn
		expect(currentPlayerId(s)).toBe('p2');
		expect(s.step).toEqual({ name: 'draw' });
		expect(getPlayer(s, 'p2').turnsTaken).toBe(1); // the Back-Up try isn't a turn
	});

	it('the first player to play it gets the try', () => {
		let s = give(give(newGame(3), 'p2', 'back-up'), 'p3', 'back-up');
		s = failClaim(s, 'B');
		s = ok(playWildcard(s, 'p3', 'back-up', ctx(T0 + 1000)));
		expect(playWildcard(s, 'p2', 'back-up', ctx(T0 + 1500)).error?.code).toBe('cannot-play');
		expect(hand(s, 'p2')).toEqual(['back-up']); // Ben keeps his
	});

	it('not by the player who failed, not after the pause, not at other times', () => {
		let s = give(give(twoEmpires(), 'p1', 'back-up'), 'p2', 'back-up');
		expect(can(s, 'p2', 'back-up')).toMatch(/right after another player fails/); // nothing failed yet
		s = failClaim(s, 'B');
		expect(can(s, 'p1', 'back-up')).toMatch(/not you/);
		expect(can(s, 'p2', 'back-up', T0 + CONFIG.backUpSeconds * 1000)).toMatch(/right after/);
		expect(playWildcard(s, 'p2', 'back-up', ctx(T0 + CONFIG.backUpSeconds * 1000)).error?.code).toBe('cannot-play');
	});

	it('a failed Back-Up try is a failed claim too: another pause, then play goes on', () => {
		let s = give(give(twoEmpires(), 'p2', 'back-up'), 'p1', 'back-up');
		s = failClaim(s, 'B');
		s = ok(playWildcard(s, 'p2', 'back-up', ctx(T0 + 1000)));
		s = ok(resolveCheck(ok(submitName(s, 'p2', 'Ben Wrong', ctx(T0 + 2000))), 'p2', false, ctx(T0 + 3000)));
		expect(s.step).toMatchObject({ name: 'backup', country: 'B', failedBy: 'p2' });
		// Anna (whose turn it is) may now use her own Back-Up on Ben's failure
		expect(can(s, 'p1', 'back-up', T0 + 3500)).toBeNull();
		s = tick(s, ctx(T0 + 3000 + CONFIG.backUpSeconds * 1000));
		expect(currentPlayerId(s)).toBe('p2');
	});

	it('the Back-Up player running out of time is a failed try', () => {
		let s = give(twoEmpires(), 'p2', 'back-up');
		s = failClaim(s, 'B');
		s = ok(playWildcard(s, 'p2', 'back-up', ctx(T0 + 1000)));
		s = tick(s, ctx(T0 + 1000 + 30_000));
		expect(s.step).toMatchObject({ name: 'backup', failedBy: 'p2' });
		expect(s.owners.B).toBeUndefined();
	});

	it('during Double Trouble: after the Back-Up try, the turn player still makes their second claim', () => {
		let s = give(give(twoEmpires(), 'p1', 'double-trouble'), 'p2', 'back-up');
		s = ok(playWildcard(s, 'p1', 'double-trouble', ctx()));
		s = failClaim(s, 'B');
		s = ok(playWildcard(s, 'p2', 'back-up', ctx(T0 + 1000)));
		s = ok(resolveCheck(ok(submitName(s, 'p2', 'Ben Backup', ctx(T0 + 2000))), 'p2', true, ctx(T0 + 3000)));
		expect(s.owners.B).toBe('p2');
		expect(currentPlayerId(s)).toBe('p1');
		expect(s.step).toEqual({ name: 'draw' });
		s = claim(s, 'G', 'Second');
		expect(s.owners.G).toBe('p1');
		expect(currentPlayerId(s)).toBe('p2');
	});

	it('nobody else can see who holds Back-Up', () => {
		const s = failClaim(give(newGame(3), 'p3', 'back-up'), 'B');
		const anna = JSON.stringify(viewFor(s, 'p1'));
		expect(anna).not.toContain('back-up');
		// Every player sees the same pause
		expect(viewFor(s, 'p1').step).toEqual(viewFor(s, 'p3').step);
	});
});

// ---------- Pausing the answer timer ----------

describe('the answer timer pauses while the server searches', () => {
	function naming(): GameState {
		const s = twoEmpires();
		return ok(pick(ok(draw(s, 'p1', ctx())), 'p1', 'B', ctx(T0)));
	}

	it('paused: the time left stays the same and it doesn’t run out', () => {
		let s = pauseAnswer(naming(), ctx(T0 + 10_000));
		expect(answerSecondsLeft(s, T0 + 10_000)).toBe(20);
		expect(answerSecondsLeft(s, T0 + 25_000)).toBe(20);
		s = tick(s, ctx(T0 + 29_000));
		expect(s.step.name).toBe('name');
		// Resumed 15 s later: 20 s still to go
		s = resumeAnswer(s, ctx(T0 + 25_000));
		expect(s.step).toMatchObject({ name: 'name', deadline: T0 + 45_000 });
		expect('paused' in s.step && s.step.paused).toBeFalsy();
		expect(tick(s, ctx(T0 + 44_999)).step.name).toBe('name');
		expect(tick(s, ctx(T0 + 45_000)).step.name).toBe('backup');
	});

	it('a lost search can’t freeze the game: the timer starts again by itself', () => {
		let s = pauseAnswer(naming(), ctx(T0 + 10_000));
		s = tick(s, ctx(T0 + 10_000 + CONFIG.searchPauseMaxSeconds * 1000));
		expect(s.step).toMatchObject({ name: 'name', deadline: T0 + 10_000 + CONFIG.searchPauseMaxSeconds * 1000 + 20_000 });
	});

	it('pausing twice or outside naming changes nothing', () => {
		const once = pauseAnswer(naming(), ctx(T0 + 5000));
		expect(pauseAnswer(once, ctx(T0 + 9000))).toEqual(once);
		const s = twoEmpires();
		expect(pauseAnswer(s, ctx()).step).toEqual(s.step);
	});
});
