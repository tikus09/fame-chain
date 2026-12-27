// Wildcards, Phase 6b (rulebook 6.4): Reverse, Sabotage, Spy, Open Season, Revolution,
// Swap, Fortress, Shield, plus test mode. Owner decisions:
//   - Swap: any target; you choose which of your countries to give when you play it;
//     a failed answer means no trade; the peace period applies.
//   - Open Season: online everyone races at once (first accepted answer wins, a rejected
//     player may try again); on one screen players answer in turn order, starting
//     with the player who played it.
//   - Sabotage: chosen when played (a country the next player could legally pick);
//     on their turn they don't draw or pick, just name. If it's no longer free, a normal turn.
//   - Revolution: the owner has 15 s (paused while searching) in any category; if they
//     fail, the player who played it gets the normal answer timer, any category; if
//     they fail too, it stays free (with the usual Back-Up pause).
//   - Spy: a hidden queue of upcoming cards; the spy reorders the next 3.
//   - Shield: whenever Revolution or Swap targets a country, everyone sees a short pause;
//     the owner may play Shield to cancel. The attacker's card is used up and their turn ends.
//   - Fortress: protected until the start of the owner's own turn three turns later.
import { describe, expect, it } from 'vitest';
import { CATEGORIES, CONFIG, WILDCARDS, type Category, type WildcardId } from '../shared/config';
import {
	arrangeSpy,
	canPlayWildcard,
	createGame,
	currentPlayerId,
	DEFAULT_SETTINGS,
	draw,
	getPlayer,
	nextPlayerId,
	passTurn,
	pick,
	PLAYABLE_WILDCARDS,
	playWildcard,
	raceProblem,
	resolveCheck,
	resolveRace,
	settingsProblem,
	submitName,
	tick,
	viewFor,
	type Ctx,
	type GameState,
	type MapData,
	type Outcome,
	type Settings,
	type WildcardChoices,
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
/** The current player's turn passes with no claim. */
const pass = (s: GameState) => ok(passTurn(s, currentPlayerId(s), ctx()));
/** The current player answers and the table accepts or rejects it. */
function answer(s: GameState, person: string, accepted: boolean, now = T0): GameState {
	const step = s.step;
	const id = step.name === 'name' && step.actor ? step.actor : currentPlayerId(s);
	s = ok(submitName(s, id, person, ctx(now)));
	return ok(resolveCheck(s, id, accepted, ctx(now)));
}
const hand = (s: GameState, id: string) => getPlayer(s, id).hand;
const can = (s: GameState, id: string, w: WildcardId, now = T0) => canPlayWildcard(s, id, w, MAP, now);
const play = (s: GameState, id: string, w: WildcardId, choices: WildcardChoices = {}, c = ctx()) => playWildcard(s, id, w, c, choices);

/** Anna (p1) owns A, Ben (p2) owns E; Anna's turn. */
function twoEmpires(count = 2): GameState {
	let s = newGame(count);
	s = claim(s, 'A', 'P1');
	s = claim(s, 'E', 'P2');
	if (count === 3) s = pass(s);
	return s;
}
/** As twoEmpires, with the peace period over (7.1). */
const afterPeace = (s: GameState): GameState => ({
	...s,
	players: s.players.map((p) => ({ ...p, turnsTaken: Math.max(p.turnsTaken, CONFIG.peaceTurnsPerPlayer) })),
});
const shieldOver = (s: GameState) => (s.step.name === 'shield' ? tick(s, ctx(s.step.deadline)) : s);

// ---------- Test mode ----------

describe('test mode (host setting)', () => {
	it('every player starts with one of each wildcard that can be played so far', () => {
		const s = newGame(3, { testMode: true });
		for (const p of s.players) expect(p.hand).toEqual([...PLAYABLE_WILDCARDS]);
		expect(s.settings.testMode).toBe(true);
	});

	it('off: empty hands, as usual', () => {
		expect(newGame(2).players.every((p) => p.hand.length === 0)).toBe(true);
	});

	it('is a valid setting while CONFIG.testModeAvailable is on', () => {
		expect(CONFIG.testModeAvailable).toBe(true);
		expect(settingsProblem({ ...DEFAULT_SETTINGS, testMode: true })).toBeNull();
	});

	it('14 cards so far (Jackpot and Embargo from Phase 7a), none needing attacks or alliances', () => {
		expect(PLAYABLE_WILDCARDS).toHaveLength(14);
		for (const w of ['attack', 'navy', 'betrayal', 'alliance'] as const) expect(PLAYABLE_WILDCARDS).not.toContain(w);
	});
});

// ---------- Reverse ----------

describe('Reverse: turn order changes direction; then play normally', () => {
	it('with 3 players the turn goes back the other way', () => {
		let s = give(twoEmpires(3), 'p1', 'reverse');
		expect(currentPlayerId(s)).toBe('p1');
		expect(nextPlayerId(s)).toBe('p2');
		s = ok(play(s, 'p1', 'reverse'));
		expect(s.direction).toBe(-1);
		expect(nextPlayerId(s)).toBe('p3');
		expect(s.step).toEqual({ name: 'draw' }); // then play normally
		s = claim(s, 'B', 'Anna 2');
		expect(currentPlayerId(s)).toBe('p3');
		s = pass(s);
		expect(currentPlayerId(s)).toBe('p2');
		expect(s.log.find((e) => e.type === 'played')).toMatchObject({ wildcard: 'reverse', player: 'p1' });
	});

	it('playing it twice turns it back', () => {
		let s = give(twoEmpires(3), 'p1', 'reverse');
		s = give(s, 'p3', 'reverse');
		s = ok(play(s, 'p1', 'reverse'));
		s = pass(s); // to Cleo
		s = ok(play(s, 'p3', 'reverse'));
		expect(s.direction).toBe(1);
		expect(nextPlayerId(s)).toBe('p1');
	});

	it('can’t be played after drawing, or on someone else’s turn', () => {
		const s = give(give(twoEmpires(), 'p1', 'reverse'), 'p2', 'reverse');
		expect(can(s, 'p2', 'reverse')).toMatch(/your own turn/);
		expect(can(ok(draw(s, 'p1', ctx())), 'p1', 'reverse')).toMatch(/before you draw/);
	});
});

// ---------- Spy ----------

describe('Spy: look at the next 3 cards and put them back in any order', () => {
	const spyRng = () => rngFrom(catR('athletes'), catR('celebrities'), catR('fictional'), catR('history-science'));

	it('shows the next 3 cards only to the spy, who reorders them; those are the next cards drawn, by whoever draws', () => {
		let s = give(twoEmpires(), 'p1', 'spy');
		s = ok(play(s, 'p1', 'spy', {}, ctx(T0, spyRng())));
		expect(s.step).toEqual({
			name: 'spy',
			cards: [
				{ kind: 'category', category: 'athletes' },
				{ kind: 'category', category: 'celebrities' },
				{ kind: 'category', category: 'fictional' },
			],
		});
		// Ben sees that Anna is spying, but not the cards
		expect(viewFor(s, 'p2').step).toEqual({ name: 'spy', cards: [] });
		expect(viewFor(s, 'p2').upcoming).toEqual([]);
		expect(viewFor(s, 'p1').step).toEqual(s.step);
		// Anna puts Fictional first, then Athletes, then Celebrities
		s = ok(arrangeSpy(s, 'p1', [2, 0, 1], ctx()));
		expect(s.step).toEqual({ name: 'draw' }); // then play normally
		// Draws take the arranged cards, whatever the random numbers say
		const other = () => rngFrom(catR('history-science'));
		s = ok(draw(s, 'p1', ctx(T0, other())));
		expect(s.step).toEqual({ name: 'pick', category: 'fictional' });
		s = ok(pick(s, 'p1', 'B', ctx()));
		s = answer(s, 'Anna Fiction', true);
		expect(currentPlayerId(s)).toBe('p2');
		s = ok(draw(s, 'p2', ctx(T0, other())));
		expect(s.step).toEqual({ name: 'pick', category: 'athletes' });
		s = ok(pick(s, 'p2', 'D', ctx()));
		s = answer(s, 'Ben Sport', true);
		s = ok(draw(s, 'p1', ctx(T0, other())));
		expect(s.step).toEqual({ name: 'pick', category: 'celebrities' });
		// After the 3, back to random
		s = ok(pick(s, 'p1', 'C', ctx()));
		s = answer(s, 'Anna Star', true);
		s = ok(draw(s, 'p2', ctx(T0, other())));
		expect(s.step).toEqual({ name: 'pick', category: 'history-science' });
	});

	it('keeping the order is fine too', () => {
		let s = give(twoEmpires(), 'p1', 'spy');
		s = ok(play(s, 'p1', 'spy', {}, ctx(T0, spyRng())));
		s = ok(arrangeSpy(s, 'p1', [0, 1, 2], ctx()));
		expect(s.upcoming.map((c) => (c.kind === 'category' ? c.category : c.wildcard))).toEqual(['athletes', 'celebrities', 'fictional']);
	});

	it('a wrong order, or someone else, is refused', () => {
		let s = give(twoEmpires(), 'p1', 'spy');
		s = ok(play(s, 'p1', 'spy', {}, ctx(T0, spyRng())));
		expect(arrangeSpy(s, 'p1', [0, 0, 1], ctx()).error).toBeDefined();
		expect(arrangeSpy(s, 'p1', [0, 1], ctx()).error).toBeDefined();
		expect(arrangeSpy(s, 'p2', [0, 1, 2], ctx()).error?.code).toBe('not-your-turn');
		// Can't draw before arranging
		expect(draw(s, 'p1', ctx()).error?.code).toBe('wrong-step');
	});

	it('can’t be played after drawing, or on someone else’s turn', () => {
		const s = give(give(twoEmpires(), 'p1', 'spy'), 'p2', 'spy');
		expect(can(s, 'p2', 'spy')).toMatch(/your own turn/);
		expect(can(ok(draw(s, 'p1', ctx())), 'p1', 'spy')).toMatch(/before you draw/);
	});
});

// ---------- Fortress ----------

describe('Fortress: one of your countries can’t be revolted or swapped for 3 rounds', () => {
	it('protects the country until the start of the owner’s own turn three turns later', () => {
		let s = give(afterPeace(twoEmpires()), 'p1', 'fortress');
		s = give(s, 'p2', 'revolution', 'swap');
		s = ok(play(s, 'p1', 'fortress', { country: 'A' }));
		expect(s.fortresses).toEqual({ A: { owner: 'p1', roundsLeft: 3 } });
		expect(s.step).toEqual({ name: 'draw' }); // then play normally
		s = pass(s); // Ben's turn
		expect(can(s, 'p2', 'revolution')).toMatch(/No other player has a country you can target/);
		expect(play(s, 'p2', 'revolution', { country: 'A' }).error?.code).toBe('cannot-play');
		s = pass(s); // Anna's turn 1 later
		expect(s.fortresses.A.roundsLeft).toBe(2);
		s = pass(pass(s)); // Anna's turn 2 later
		expect(s.fortresses.A.roundsLeft).toBe(1);
		s = pass(s); // Ben: still protected
		expect(can(s, 'p2', 'swap')).toMatch(/No other player/);
		s = pass(s); // Anna's turn 3 later: the fortress is gone
		expect(s.fortresses).toEqual({});
		s = pass(s);
		expect(can(s, 'p2', 'revolution')).toBeNull();
	});

	it('everyone sees which country and for how long', () => {
		let s = give(twoEmpires(), 'p1', 'fortress');
		s = ok(play(s, 'p1', 'fortress', { country: 'A' }));
		expect(s.log.at(-1)).toMatchObject({ type: 'played', wildcard: 'fortress', country: 'A' });
		expect(viewFor(s, 'p2').fortresses).toEqual({ A: { owner: 'p1', roundsLeft: 3 } });
	});

	it('only on a country of your own that isn’t already protected', () => {
		let s = give(twoEmpires(), 'p1', 'fortress', 'fortress');
		expect(play(s, 'p1', 'fortress', { country: 'E' }).error?.message).toMatch(/highlighted/);
		expect(play(s, 'p1', 'fortress', { country: 'B' }).error?.message).toMatch(/highlighted/);
		expect(play(s, 'p1', 'fortress').error?.message).toMatch(/highlighted/);
		s = ok(play(s, 'p1', 'fortress', { country: 'A' }));
		s = pass(pass(s));
		expect(can(s, 'p1', 'fortress')).toMatch(/no country to protect/);
	});

	it('not if you own no country', () => {
		const s = give(newGame(), 'p1', 'fortress');
		expect(can(s, 'p1', 'fortress')).toMatch(/no country to protect/);
	});
});

// ---------- Sabotage ----------

describe('Sabotage: you choose the category and the country for the next player’s turn', () => {
	it('the next player doesn’t draw or pick; they just name a person', () => {
		let s = give(twoEmpires(), 'p1', 'sabotage');
		s = ok(play(s, 'p1', 'sabotage', { country: 'D', category: 'fictional' }));
		expect(s.log.at(-1)).toMatchObject({ type: 'played', wildcard: 'sabotage', country: 'D', category: 'fictional', target: 'p2' });
		expect(s.step).toEqual({ name: 'draw' }); // Anna then plays normally
		s = claim(s, 'B', 'Anna 1', T0 + 1000);
		expect(currentPlayerId(s)).toBe('p2');
		expect(s.step).toEqual({ name: 'name', category: 'fictional', country: 'D', deadline: T0 + 1000 + 30_000 });
		expect(s.log.at(-1)).toMatchObject({ type: 'sabotaged', player: 'p2', by: 'p1', country: 'D', category: 'fictional' });
		expect(s.sabotage).toBeNull();
		s = answer(s, 'Ben Fiction', true, T0 + 1000);
		expect(s.owners.D).toBe('p2');
		expect(currentPlayerId(s)).toBe('p1');
	});

	it('a failed answer is a failed claim (with the Back-Up pause)', () => {
		let s = give(twoEmpires(), 'p1', 'sabotage');
		s = ok(play(s, 'p1', 'sabotage', { country: 'F', category: 'history-science' }));
		s = pass(s);
		s = answer(s, 'Nobody', false);
		expect(s.step).toMatchObject({ name: 'backup', country: 'F', category: 'history-science', failedBy: 'p2' });
		s = tick(s, ctx(T0 + CONFIG.backUpSeconds * 1000));
		expect(currentPlayerId(s)).toBe('p1');
	});

	it('if the country isn’t free any more by then, it’s a normal turn', () => {
		let s = give(twoEmpires(), 'p1', 'sabotage');
		s = ok(play(s, 'p1', 'sabotage', { country: 'D', category: 'fictional' }));
		s = { ...s, owners: { ...s.owners, D: 'p1' } }; // as if Anna took it
		s = pass(s);
		expect(currentPlayerId(s)).toBe('p2');
		expect(s.step).toEqual({ name: 'draw' });
		expect(s.sabotage).toBeNull();
	});

	it('the country must be one the next player could legally pick, and a category is needed', () => {
		const s = give(twoEmpires(), 'p1', 'sabotage');
		expect(play(s, 'p1', 'sabotage', { country: 'B', category: 'athletes' }).error?.message).toMatch(/highlighted/); // not next to Ben
		expect(play(s, 'p1', 'sabotage', { country: 'E', category: 'athletes' }).error?.message).toMatch(/highlighted/); // taken
		expect(play(s, 'p1', 'sabotage', { country: 'D' }).error?.message).toMatch(/category/);
		const off = { ...s, settings: { ...s.settings, friendsFamily: false } };
		expect(play(off, 'p1', 'sabotage', { country: 'D', category: 'friends-family' }).error?.message).toMatch(/category/); // switched off
	});

	it('not if the next player has no free country they could claim', () => {
		let s = give(twoEmpires(), 'p1', 'sabotage');
		s = { ...s, owners: { ...s.owners, D: 'p1', F: 'p1' } };
		expect(can(s, 'p1', 'sabotage')).toMatch(/next player has no free country/);
	});

	it('not after drawing', () => {
		const s = give(twoEmpires(), 'p1', 'sabotage');
		expect(can(ok(draw(s, 'p1', ctx())), 'p1', 'sabotage')).toMatch(/before you draw/);
	});
});

// ---------- Revolution ----------

describe('Revolution: the owner has 15 seconds to name a new person, or the country becomes free', () => {
	function revolt(): GameState {
		let s = give(afterPeace(twoEmpires()), 'p1', 'revolution');
		s = ok(play(s, 'p1', 'revolution', { country: 'E' }));
		return s;
	}

	it('everyone sees a short Shield pause first, even when the owner has no Shield', () => {
		const s = revolt();
		expect(s.step).toEqual({ name: 'shield', action: 'revolution', by: 'p1', owner: 'p2', country: 'E', deadline: T0 + CONFIG.shieldSeconds * 1000 });
		expect(s.log.at(-1)).toMatchObject({ type: 'played', wildcard: 'revolution', country: 'E' });
		expect(hand(s, 'p1')).toEqual([]);
	});

	it('the owner names a new person in time (any category): they keep it, and the turn ends', () => {
		let s = shieldOver(revolt());
		const at = T0 + CONFIG.shieldSeconds * 1000;
		expect(s.step).toEqual({
			name: 'name',
			category: 'any',
			country: 'E',
			deadline: at + CONFIG.revolutionSeconds * 1000,
			actor: 'p2',
			purpose: 'defend',
		});
		expect(currentPlayerId(s)).toBe('p1'); // still Anna's turn, but Ben answers
		expect(submitName(s, 'p1', 'Someone', ctx(at)).error?.code).toBe('not-your-turn');
		s = answer(s, 'Ben Defends', true, at);
		expect(s.owners.E).toBe('p2');
		expect(getPlayer(s, 'p2').names).toContain('Ben Defends');
		expect(s.log.some((e) => e.type === 'defended' && e.country === 'E')).toBe(true);
		expect(currentPlayerId(s)).toBe('p2');
		expect(s.step).toEqual({ name: 'draw' });
	});

	it('the owner fails: it becomes free and the player who played it may claim it straight away (any category)', () => {
		let s = shieldOver(revolt());
		const at = T0 + CONFIG.shieldSeconds * 1000;
		s = tick(s, ctx(at + CONFIG.revolutionSeconds * 1000)); // Ben runs out of time
		expect(s.owners.E).toBeUndefined();
		expect(s.log.some((e) => e.type === 'revolted' && e.country === 'E')).toBe(true);
		const now = at + CONFIG.revolutionSeconds * 1000;
		expect(s.step).toEqual({ name: 'name', category: 'any', country: 'E', deadline: now + 30_000, actor: 'p1', purpose: 'revolt' });
		s = answer(s, 'Anna Takes', true, now);
		expect(s.owners.E).toBe('p1'); // even though E isn't next to A
		expect(currentPlayerId(s)).toBe('p2'); // it replaced Anna's turn
	});

	it('both fail: it stays free, after the usual Back-Up pause; then the turn ends', () => {
		let s = shieldOver(revolt());
		s = answer(s, 'Wrong', false, T0 + 6000);
		expect(s.owners.E).toBeUndefined();
		s = answer(s, 'Wrong too', false, T0 + 6000);
		expect(s.step).toMatchObject({ name: 'backup', country: 'E', category: 'any', failedBy: 'p1' });
		s = tick(s, ctx(T0 + 6000 + CONFIG.backUpSeconds * 1000));
		expect(s.owners.E).toBeUndefined();
		expect(currentPlayerId(s)).toBe('p2');
	});

	it('not during the peace period', () => {
		const s = give(twoEmpires(), 'p1', 'revolution');
		expect(can(s, 'p1', 'revolution')).toMatch(/peace period/);
	});

	it('only another player’s country', () => {
		const s = give(afterPeace(twoEmpires()), 'p1', 'revolution');
		expect(play(s, 'p1', 'revolution', { country: 'A' }).error?.message).toMatch(/highlighted/);
		expect(play(s, 'p1', 'revolution', { country: 'B' }).error?.message).toMatch(/highlighted/);
		expect(play(s, 'p1', 'revolution').error?.message).toMatch(/highlighted/);
	});

	it('not if no other player owns a country', () => {
		let s = afterPeace(newGame());
		s = give(pass(claim(s, 'A', 'P1')), 'p1', 'revolution');
		expect(can(s, 'p1', 'revolution')).toMatch(/No other player/);
	});
});

// ---------- Shield ----------

describe('Shield (Anytime): cancel a Revolution or Swap on your country', () => {
	it('cancels Revolution; the attacker’s card is used up and their turn ends', () => {
		let s = give(afterPeace(twoEmpires()), 'p1', 'revolution');
		s = give(s, 'p2', 'shield');
		s = ok(play(s, 'p1', 'revolution', { country: 'E' }));
		expect(can(s, 'p2', 'shield', T0 + 1000)).toBeNull();
		s = ok(play(s, 'p2', 'shield', {}, ctx(T0 + 1000)));
		expect(s.owners.E).toBe('p2');
		expect(hand(s, 'p1')).toEqual([]);
		expect(hand(s, 'p2')).toEqual([]);
		expect(s.log.some((e) => e.type === 'shielded' && e.country === 'E' && e.action === 'revolution')).toBe(true);
		expect(currentPlayerId(s)).toBe('p2');
		expect(s.step).toEqual({ name: 'draw' });
	});

	it('cancels Swap', () => {
		let s = give(afterPeace(twoEmpires()), 'p1', 'swap');
		s = give(s, 'p2', 'shield');
		s = ok(play(s, 'p1', 'swap', { country: 'E', give: 'A' }));
		s = ok(play(s, 'p2', 'shield', {}, ctx(T0 + 1000)));
		expect(s.owners).toMatchObject({ A: 'p1', E: 'p2' });
		expect(currentPlayerId(s)).toBe('p2');
	});

	it('only by the owner, only during the pause', () => {
		let s = give(afterPeace(twoEmpires()), 'p1', 'revolution', 'shield');
		s = give(s, 'p2', 'shield');
		expect(can(s, 'p2', 'shield')).toMatch(/revolted or swapped/);
		s = ok(play(s, 'p1', 'revolution', { country: 'E' }));
		expect(can(s, 'p1', 'shield')).toMatch(/your own countries/);
		expect(can(s, 'p2', 'shield', T0 + CONFIG.shieldSeconds * 1000)).toMatch(/revolted or swapped/);
	});
});

// ---------- Swap ----------

describe('Swap: draw a card, name a person from their country, then trade it for one of yours', () => {
	it('accepted: the two players trade; the turn ends', () => {
		let s = give(afterPeace(twoEmpires()), 'p1', 'swap');
		s = ok(play(s, 'p1', 'swap', { country: 'E', give: 'A' }));
		expect(s.step).toMatchObject({ name: 'shield', action: 'swap', owner: 'p2', country: 'E', give: 'A' });
		expect(s.log.at(-1)).toMatchObject({ type: 'played', wildcard: 'swap', country: 'E', give: 'A' });
		const at = T0 + CONFIG.shieldSeconds * 1000;
		s = tick(s, ctx(at, rngFrom(catR('celebrities'))));
		expect(s.step).toEqual({ name: 'name', category: 'celebrities', country: 'E', deadline: at + 30_000, purpose: 'swap', give: 'A' });
		expect(s.log.at(-1)).toMatchObject({ type: 'drew', player: 'p1', card: { kind: 'category', category: 'celebrities' } });
		s = answer(s, 'Ben Country Star', true, at);
		expect(s.owners).toMatchObject({ A: 'p2', E: 'p1' });
		expect(getPlayer(s, 'p1').names).toContain('Ben Country Star');
		expect(s.log.some((e) => e.type === 'swapped' && e.got === 'E' && e.gave === 'A' && e.other === 'p2')).toBe(true);
		expect(currentPlayerId(s)).toBe('p2');
	});

	it('a failed answer means no trade (no Back-Up pause); the turn ends', () => {
		let s = give(afterPeace(twoEmpires()), 'p1', 'swap');
		s = ok(play(s, 'p1', 'swap', { country: 'E', give: 'A' }));
		s = shieldOver(s);
		s = answer(s, 'Wrong', false);
		expect(s.owners).toMatchObject({ A: 'p1', E: 'p2' });
		expect(currentPlayerId(s)).toBe('p2');
		expect(s.step).toEqual({ name: 'draw' });
	});

	it('time running out is a failed answer too', () => {
		let s = give(afterPeace(twoEmpires()), 'p1', 'swap');
		s = shieldOver(ok(play(s, 'p1', 'swap', { country: 'E', give: 'A' })));
		s = tick(s, ctx(T0 + 60_000));
		expect(s.owners).toMatchObject({ A: 'p1', E: 'p2' });
		expect(currentPlayerId(s)).toBe('p2');
	});

	it('a wildcard drawn goes to your hand and you draw again', () => {
		let s = give(afterPeace(twoEmpires()), 'p1', 'swap');
		s = ok(play(s, 'p1', 'swap', { country: 'E', give: 'A' }));
		s = tick(s, ctx(T0 + 6000, rngFrom(...wildR('jackpot'), catR('athletes'))));
		expect(hand(s, 'p1')).toEqual(['jackpot']);
		expect(s.step).toMatchObject({ name: 'name', category: 'athletes', purpose: 'swap' });
	});

	it('needs a target that isn’t yours and a country of yours to give', () => {
		const s = give(afterPeace(twoEmpires()), 'p1', 'swap');
		expect(play(s, 'p1', 'swap', { country: 'E' }).error?.message).toMatch(/give/);
		expect(play(s, 'p1', 'swap', { country: 'E', give: 'E' }).error?.message).toMatch(/give/);
		expect(play(s, 'p1', 'swap', { country: 'A', give: 'A' }).error?.message).toMatch(/highlighted/);
	});

	it('not if you own no country, and not during the peace period', () => {
		let s = afterPeace(newGame());
		s = give(claim(s, 'A', 'P1'), 'p2', 'swap');
		expect(can(s, 'p2', 'swap')).toMatch(/country of your own/);
		expect(can(give(twoEmpires(), 'p1', 'swap'), 'p1', 'swap')).toMatch(/peace period/);
	});
});

// ---------- Open Season ----------

describe('Open Season: a random free country; the first accepted answer wins it', () => {
	it('one screen: players answer in turn order, starting with the player who played it', () => {
		let s = give(twoEmpires(3), 'p1', 'open-season');
		// Free: B, C, D, F, G. A random number of 0.5 picks the 3rd: D.
		s = ok(play(s, 'p1', 'open-season', {}, ctx(T0, rngFrom(0.5))));
		expect(s.log.at(-1)).toMatchObject({ type: 'played', wildcard: 'open-season' });
		expect(s.step).toEqual({ name: 'name', category: 'any', country: 'D', deadline: T0 + 30_000, actor: 'p1', purpose: 'race', queue: ['p2', 'p3'] });
		s = answer(s, 'Wrong', false);
		expect(s.step).toMatchObject({ name: 'name', actor: 'p2', queue: ['p3'], country: 'D' });
		s = answer(s, 'Cleo?', false);
		expect(s.step).toMatchObject({ name: 'name', actor: 'p3', queue: [] });
		s = answer(s, 'Cleo Knows', true);
		expect(s.owners.D).toBe('p3'); // even though Cleo owns nothing next to it
		expect(currentPlayerId(s)).toBe('p2'); // it replaced Anna's turn
	});

	it('one screen, in Reverse: the order goes the other way', () => {
		let s = give(twoEmpires(3), 'p1', 'open-season');
		s = { ...s, direction: -1 };
		s = ok(play(s, 'p1', 'open-season', {}, ctx(T0, rngFrom(0))));
		expect(s.step).toMatchObject({ actor: 'p1', queue: ['p3', 'p2'], country: 'B' });
	});

	it('nobody gets it: it stays free, and the turn ends', () => {
		let s = give(twoEmpires(), 'p1', 'open-season');
		s = ok(play(s, 'p1', 'open-season', {}, ctx(T0, rngFrom(0))));
		s = answer(s, 'No', false);
		s = tick(s, ctx(T0 + 31_000)); // Ben runs out of time
		expect(s.owners.B).toBeUndefined();
		expect(s.log.some((e) => e.type === 'race-over')).toBe(true);
		expect(currentPlayerId(s)).toBe('p2');
	});

	it('online: everyone races at once; a rejected player may try again; the first accepted answer wins', () => {
		let s = give(twoEmpires(3), 'p1', 'open-season');
		s = ok(play(s, 'p1', 'open-season', { together: true }, ctx(T0, rngFrom(0))));
		expect(s.step).toEqual({ name: 'race', country: 'B', deadline: T0 + 30_000 });
		expect(raceProblem(s, 'p3', T0)).toBeNull();
		s = ok(resolveRace(s, 'p3', 'Wrong', false, ctx(T0 + 1000)));
		expect(s.step.name).toBe('race');
		expect(raceProblem(s, 'p3', T0 + 1000)).toBeNull(); // may try again
		s = ok(resolveRace(s, 'p2', 'Ben Wins', true, ctx(T0 + 2000), 'Q1'));
		expect(s.owners.B).toBe('p2');
		expect(getPlayer(s, 'p2').names).toContain('Ben Wins');
		expect(currentPlayerId(s)).toBe('p2');
		// A later answer is too late
		expect(resolveRace(s, 'p3', 'Cleo', true, ctx(T0 + 2500)).error?.code).toBe('wrong-step');
	});

	it('online: a name already used is refused; time running out ends it with nobody winning', () => {
		let s = give(twoEmpires(), 'p1', 'open-season');
		s = ok(play(s, 'p1', 'open-season', { together: true }, ctx(T0, rngFrom(0))));
		expect(raceProblem(s, 'p2', T0, 'P1')).toMatch(/already been named/);
		expect(raceProblem(s, 'p2', T0 + 30_000)).toMatch(/no Open Season/);
		s = tick(s, ctx(T0 + 30_000));
		expect(s.owners.B).toBeUndefined();
		expect(currentPlayerId(s)).toBe('p2');
	});

	it('not when there are no free countries', () => {
		let s = give(twoEmpires(), 'p1', 'open-season');
		s = { ...s, owners: Object.fromEntries(MAP.codes.map((c) => [c, 'p2'])) };
		expect(can(s, 'p1', 'open-season')).toMatch(/no free countries/);
	});
});
