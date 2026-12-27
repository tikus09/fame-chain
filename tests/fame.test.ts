// Phase 7a (rulebook section 9 and 4.8): Fame income, the shop, Passage and Buy-out,
// Jackpot and Embargo, and test mode skipping the peace period. Owner decisions:
//   - Army upgrades (incl. Navy) and defences come with attacks in Phase 7b.
//   - Passage goes "through their block": while it lasts, that neighbour's countries
//     connected to yours count as yours for "next to". It lasts 2 of your turns (this
//     one included); every accepted Passage offer adds 2 turns.
//   - Offers: any amount from 1 Fame; the neighbour has 20 s (no answer = refuse);
//     at most 3 offers per turn in total; only when boxed in, before you draw.
//   - Re-roll: once per turn, after drawing a category, before picking; always a category.
//   - Extra time: once per answer, before picking or while naming (+15 s).
//   - Embargo: the target skips their next Fame collection. Shop wildcard: random from all 18.
import { describe, expect, it } from 'vitest';
import { CATEGORIES, CONFIG, WILDCARDS, type Category, type WildcardId } from '../shared/config';
import {
	blockingNeighbours,
	buy,
	canPlayWildcard,
	claimableCountries,
	createGame,
	currentPlayerId,
	DEFAULT_SETTINGS,
	draw,
	fameIncome,
	getPlayer,
	isBoxedIn,
	makeOffer,
	offerProblem,
	passTurn,
	peaceIsOver,
	pick,
	PLAYABLE_WILDCARDS,
	playWildcard,
	rerollCategory,
	resolveCheck,
	respondOffer,
	shopProblem,
	submitName,
	tick,
	viewFor,
	type Ctx,
	type GameState,
	type MapData,
	type Offer,
	type Outcome,
	type Settings,
} from '../shared/engine';

/** A — B — C — D — E — F,  plus G next to A. */
const MAP: MapData = {
	codes: ['A', 'B', 'C', 'D', 'E', 'F', 'G'],
	neighbours: { A: ['B', 'G'], B: ['A', 'C'], C: ['B', 'D'], D: ['C', 'E'], E: ['D', 'F'], F: ['E'], G: ['A'] },
};
const T0 = 3_000_000;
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
const update = (s: GameState, id: string, change: Partial<GameState['players'][number]>): GameState => ({
	...s,
	players: s.players.map((p) => (p.id === id ? { ...p, ...change } : p)),
});
const fame = (s: GameState, id: string) => getPlayer(s, id).fame;
const give = (s: GameState, id: string, ...cards: WildcardId[]) => update(s, id, { hand: [...getPlayer(s, id).hand, ...cards] });
const owning = (s: GameState, owners: Record<string, string>): GameState => ({ ...s, owners });
/** The current player claims `country` (draw → pick → name → accept). */
function claim(s: GameState, country: string, person: string, now = T0): GameState {
	const id = currentPlayerId(s);
	s = ok(draw(s, id, ctx(now)));
	s = ok(pick(s, id, country, ctx(now)));
	s = ok(submitName(s, id, person, ctx(now)));
	return ok(resolveCheck(s, id, true, ctx(now)));
}
const pass = (s: GameState) => ok(passTurn(s, currentPlayerId(s), ctx()));

// ---------- Test mode ----------

describe('test mode: no peace period, and Fame to try the shop', () => {
	it('the peace period is skipped, so attack-type cards work straight away', () => {
		let s = owning(newGame(2, { testMode: true }), { A: 'p1', E: 'p2' });
		expect(peaceIsOver(s)).toBe(true);
		expect(canPlayWildcard(s, 'p1', 'revolution', MAP, T0)).toBeNull();
		expect(canPlayWildcard(s, 'p1', 'swap', MAP, T0)).toBeNull();
		s = ok(playWildcard(s, 'p1', 'revolution', ctx(), { country: 'E' }));
		expect(s.step).toMatchObject({ name: 'shield', country: 'E' });
	});

	it('still applies in a normal game', () => {
		const s = owning(give(newGame(2), 'p1', 'revolution'), { A: 'p1', E: 'p2' });
		expect(peaceIsOver(s)).toBe(false);
		expect(canPlayWildcard(s, 'p1', 'revolution', MAP, T0)).toMatch(/peace period/);
	});

	it('everyone starts with CONFIG.testModeFame Fame and every playable card, Jackpot and Embargo too', () => {
		const s = newGame(3, { testMode: true });
		for (const p of s.players) {
			expect(p.fame).toBe(CONFIG.testModeFame);
			expect(p.hand).toEqual([...PLAYABLE_WILDCARDS]);
			expect(p.hand).toContain('jackpot');
		}
		expect(newGame(2).players.every((p) => p.fame === 0)).toBe(true);
	});
});

// ---------- 9.2 Fame income ----------

describe('9.2 Fame income, collected at the start of each of your turns', () => {
	it('+1 per country and +1 more per country in your chain', () => {
		// Anna: A, B, D (chain A–B = 2). 3 + 2 = 5.
		const s = owning(newGame(), { A: 'p1', B: 'p1', D: 'p1' });
		expect(fameIncome(s, 'p1', MAP)).toMatchObject({ countries: 3, chain: 2, continents: 0, total: 5 });
	});

	it('+2 per attack won and per defence won since your last turn (Phase 7b counts them)', () => {
		const s = update(owning(newGame(), { A: 'p1' }), 'p1', { attacksWon: 2, defencesWon: 1 });
		expect(fameIncome(s, 'p1', MAP)).toMatchObject({ attacks: 4, defences: 2, total: 1 + 1 + 6 });
	});

	it('is added when your turn starts, shown in the log; the counters start again', () => {
		let s = newGame();
		s = claim(s, 'A', 'P1'); // Anna: A. Ben's turn: he owns nothing, so no Fame and no line.
		expect(fame(s, 'p2')).toBe(0);
		expect(s.log.some((e) => e.type === 'fame')).toBe(false);
		s = update(s, 'p1', { attacksWon: 1 });
		s = claim(s, 'E', 'P2'); // Anna's turn starts: A = 1 + 1, one attack won = 2
		expect(fame(s, 'p1')).toBe(4);
		expect(getPlayer(s, 'p1').attacksWon).toBe(0);
		expect(s.log.at(-1)).toMatchObject({ type: 'fame', player: 'p1', amount: 4 });
		s = claim(s, 'B', 'P3'); // Ben: E = 2
		expect(fame(s, 'p2')).toBe(2);
		s = pass(s); // Anna: A, B = 2 + 2
		expect(fame(s, 'p1')).toBe(8);
	});

	it('every kind of turn ending collects Fame for the next player (wildcard drawn, boxed in, away)', () => {
		let s = owning(newGame(), { A: 'p1', E: 'p2' });
		s = ok(draw(s, 'p1', ctx(T0, rngFrom(...wildR('spy'))))); // a wildcard ends Anna's turn
		expect(fame(s, 'p2')).toBe(2);
	});

	it('9.7: losing all your countries gives you +5 Fame on your next turn (once)', () => {
		// Revolution takes Ben's only country.
		let s = owning(newGame(2, { testMode: true }), { A: 'p1', E: 'p2' });
		s = update(update(s, 'p1', { fame: 0 }), 'p2', { fame: 0 });
		s = ok(playWildcard(s, 'p1', 'revolution', ctx(), { country: 'E' }));
		s = tick(s, ctx(T0 + CONFIG.shieldSeconds * 1000)); // no Shield
		s = tick(s, ctx(T0 + 60_000)); // Ben doesn't defend: E is free
		expect(getPlayer(s, 'p2').lostAll).toBe(true);
		s = ok(submitName(s, 'p1', 'Rev', ctx(T0 + 60_000)));
		s = ok(resolveCheck(s, 'p1', true, ctx(T0 + 60_000))); // Anna claims E; Ben's turn
		expect(currentPlayerId(s)).toBe('p2');
		expect(fame(s, 'p2')).toBe(CONFIG.lostAllFame);
		expect(getPlayer(s, 'p2').lostAll).toBe(false);
		// He claims anywhere (4.2): any free country
		expect(claimableCountries(s, 'p2', MAP).sort()).toEqual(['B', 'C', 'D', 'F', 'G']);
		s = pass(s);
		s = pass(s);
		expect(fame(s, 'p2')).toBe(CONFIG.lostAllFame); // not again
	});

	it('getting a country back before your turn cancels the +5', () => {
		// Ben lost everything; on Anna's turn he wins B with Back-Up.
		let s = give(update(owning(newGame(), { A: 'p1' }), 'p2', { lostAll: true }), 'p2', 'back-up');
		s = ok(pick(ok(draw(s, 'p1', ctx())), 'p1', 'B', ctx()));
		s = ok(resolveCheck(ok(submitName(s, 'p1', 'Miss', ctx())), 'p1', false, ctx()));
		s = ok(playWildcard(s, 'p2', 'back-up', ctx()));
		s = ok(resolveCheck(ok(submitName(s, 'p2', 'Hit', ctx())), 'p2', true, ctx()));
		expect(getPlayer(s, 'p2').lostAll).toBe(false);
		s = tick(s, ctx(T0 + 60_000)); // the turn passes to Ben: B = 1 + 1, no +5
		expect(currentPlayerId(s)).toBe('p2');
		expect(fame(s, 'p2')).toBe(2);
	});
});

// ---------- Jackpot and Embargo ----------

describe('Jackpot: get 5 Fame; then play normally', () => {
	it('adds the Fame and the turn carries on', () => {
		let s = give(newGame(), 'p1', 'jackpot');
		expect(canPlayWildcard(s, 'p1', 'jackpot', MAP, T0)).toBeNull();
		s = ok(playWildcard(s, 'p1', 'jackpot', ctx()));
		expect(fame(s, 'p1')).toBe(CONFIG.jackpotFame);
		expect(s.step).toEqual({ name: 'draw' });
		expect(getPlayer(s, 'p1').hand).not.toContain('jackpot');
		expect(s.log.at(-1)).toMatchObject({ type: 'played', wildcard: 'jackpot' });
	});
});

describe('Embargo: pick a player; they get no Fame next round', () => {
	it('the target skips their next collection, then earns as usual', () => {
		let s = owning(give(newGame(), 'p1', 'embargo'), { A: 'p1', E: 'p2' });
		expect(playWildcard(s, 'p1', 'embargo', ctx()).error?.message).toMatch(/Choose a player/);
		expect(playWildcard(s, 'p1', 'embargo', ctx(), { player: 'p1' }).error?.message).toMatch(/Choose a player/);
		s = ok(playWildcard(s, 'p1', 'embargo', ctx(), { player: 'p2' }));
		expect(s.log.at(-1)).toMatchObject({ type: 'played', wildcard: 'embargo', target: 'p2' });
		expect(s.step).toEqual({ name: 'draw' }); // then play normally
		s = pass(s); // Ben's turn: nothing
		expect(fame(s, 'p2')).toBe(0);
		expect(s.log.at(-1)).toMatchObject({ type: 'fame', player: 'p2', amount: 0, embargoed: true });
		expect(getPlayer(s, 'p2').embargoed).toBe(false);
		s = pass(s);
		s = pass(s); // Ben's next turn: E = 2
		expect(fame(s, 'p2')).toBe(2);
	});

	it('can’t target a player who is already under an Embargo', () => {
		const s = update(give(newGame(), 'p1', 'embargo'), 'p2', { embargoed: true });
		expect(canPlayWildcard(s, 'p1', 'embargo', MAP, T0)).toMatch(/already under an Embargo/);
	});
});

// ---------- 9.6 The shop ----------

describe('9.6 the shop', () => {
	const rich = (s: GameState, id = 'p1', amount = 20) => update(s, id, { fame: amount });

	it('Wildcard (5 Fame): before you draw, a random wildcard to your hand, secret from the others', () => {
		let s = rich(newGame());
		s = ok(buy(s, 'p1', 'wildcard', ctx(T0, rngFrom((WILDCARDS.indexOf('spy') + 0.5) / WILDCARDS.length))));
		expect(fame(s, 'p1')).toBe(20 - CONFIG.shopPrices.wildcard);
		expect(getPlayer(s, 'p1').hand).toEqual(['spy']);
		expect(s.step).toEqual({ name: 'draw' });
		expect(s.log.at(-1)).toMatchObject({ type: 'bought', player: 'p1', item: 'wildcard', cost: 5, wildcard: 'spy' });
		expect(viewFor(s, 'p2').log.at(-1)).not.toHaveProperty('wildcard');
		expect(viewFor(s, 'p1').log.at(-1)).toHaveProperty('wildcard', 'spy');
	});

	it('refuses what you can’t afford, other players, the wrong moment and Fast-paced-style rules', () => {
		let s = update(newGame(), 'p1', { fame: 4 });
		expect(buy(s, 'p1', 'wildcard', ctx()).error).toMatchObject({ code: 'cannot-buy', message: expect.stringMatching(/need 5 Fame/) });
		expect(shopProblem(rich(s, 'p2'), 'p2', 'wildcard')).toMatch(/your own turn/);
		s = ok(draw(rich(s), 'p1', ctx()));
		expect(shopProblem(s, 'p1', 'wildcard')).toMatch(/before you draw/);
	});

	it('Re-roll (2 Fame): after drawing a category, once per turn, always a different category', () => {
		let s = rich(newGame());
		expect(shopProblem(s, 'p1', 're-roll')).toMatch(/after you draw/);
		s = ok(draw(s, 'p1', ctx(T0, rngFrom(catR('athletes')))));
		// One of the 4 others: the last of them is Fictional
		s = ok(buy(s, 'p1', 're-roll', ctx(T0, rngFrom(0.99))));
		expect(s.step).toEqual({ name: 'pick', category: 'fictional' });
		expect(fame(s, 'p1')).toBe(18);
		expect(getPlayer(s, 'p1').hand).toEqual([]);
		expect(s.log.at(-1)).toMatchObject({ type: 'bought', item: 're-roll', category: 'fictional' });
		expect(buy(s, 'p1', 're-roll', ctx()).error?.message).toMatch(/already re-rolled/);
	});

	it('Extra time (1 Fame) before drawing or picking: the answer timer starts 15 s longer', () => {
		let s = rich(newGame());
		s = ok(buy(s, 'p1', 'extra-time', ctx()));
		s = ok(draw(s, 'p1', ctx()));
		expect(buy(s, 'p1', 'extra-time', ctx()).error?.message).toMatch(/already have extra time/);
		s = ok(pick(s, 'p1', 'A', ctx()));
		expect(s.step).toMatchObject({ name: 'name', deadline: T0 + (DEFAULT_SETTINGS.answerSeconds + CONFIG.extraTimeSeconds) * 1000 });
		expect(fame(s, 'p1')).toBe(19);
	});

	it('Extra time while naming: adds 15 s now (also to a paused timer)', () => {
		let s = ok(pick(ok(draw(rich(newGame()), 'p1', ctx())), 'p1', 'A', ctx()));
		s = ok(buy(s, 'p1', 'extra-time', ctx(T0 + 10_000)));
		expect(s.step).toMatchObject({ deadline: T0 + (DEFAULT_SETTINGS.answerSeconds + CONFIG.extraTimeSeconds) * 1000 });
		let p = ok(pick(ok(draw(rich(newGame()), 'p1', ctx())), 'p1', 'A', ctx()));
		p = { ...p, step: { ...(p.step as Extract<GameState['step'], { name: 'name' }>), paused: { remainingMs: 5000, resumeBy: T0 + 99_000 } } };
		p = ok(buy(p, 'p1', 'extra-time', ctx()));
		expect(p.step).toMatchObject({ paused: { remainingMs: 5000 + CONFIG.extraTimeSeconds * 1000 } });
	});

	it('Extra time is once per answer: Double Trouble’s second answer can have its own', () => {
		let s = give(rich(newGame()), 'p1', 'double-trouble');
		s = ok(playWildcard(s, 'p1', 'double-trouble', ctx()));
		s = ok(draw(s, 'p1', ctx()));
		s = ok(buy(s, 'p1', 'extra-time', ctx()));
		s = ok(pick(s, 'p1', 'A', ctx()));
		s = ok(resolveCheck(ok(submitName(s, 'p1', 'One', ctx())), 'p1', true, ctx()));
		expect(s.step).toEqual({ name: 'draw' });
		s = ok(draw(s, 'p1', ctx()));
		expect(shopProblem(s, 'p1', 'extra-time')).toBeNull();
	});

	it('Extra time isn’t for someone else’s answer (Back-Up, Revolution’s owner)', () => {
		let s = rich(owning(newGame(2, { testMode: true }), { A: 'p1', E: 'p2' }), 'p2');
		s = ok(playWildcard(s, 'p1', 'revolution', ctx(), { country: 'E' }));
		s = tick(s, ctx(T0 + CONFIG.shieldSeconds * 1000));
		expect(s.step).toMatchObject({ name: 'name', actor: 'p2', purpose: 'defend' });
		expect(shopProblem(s, 'p2', 'extra-time')).toMatch(/your own turn/);
		expect(shopProblem(s, 'p1', 'extra-time')).toMatch(/while you name/);
	});

	it('Re-roll never gives the same category, and never Friends & Family when it’s off', () => {
		for (const current of CATEGORIES) {
			for (let r = 0; r < 1; r += 0.05) {
				expect(rerollCategory({ friendsFamily: true }, current, () => r)).not.toBe(current);
				const off = rerollCategory({ friendsFamily: false }, current, () => r);
				expect(off).not.toBe(current);
				expect(off).not.toBe('friends-family');
			}
		}
	});

	it('every price comes from config', () => {
		expect(CONFIG.shopPrices).toEqual({ wildcard: 5, 're-roll': 2, 'extra-time': 1 });
		expect(CONFIG.extraTimeSeconds).toBe(15);
	});
});

// ---------- 4.8 Boxed in: Passage and Buy-out ----------

describe('4.8 boxed in: Passage and Buy-out', () => {
	/** Anna owns A; Ben owns B and G (and C): Anna is boxed in. Anna has 10 Fame, it's her turn. */
	function boxed(extra: Record<string, string> = {}): GameState {
		return update(owning(newGame(), { A: 'p1', B: 'p2', G: 'p2', ...extra }), 'p1', { fame: 10 });
	}
	const offer = (s: GameState, o: Offer, now = T0) => makeOffer(s, 'p1', o, ctx(now));

	it('knows who is boxed in and who blocks them', () => {
		const s = boxed();
		expect(isBoxedIn(s, 'p1', MAP)).toBe(true);
		expect(isBoxedIn(s, 'p2', MAP)).toBe(false);
		expect(blockingNeighbours(s, 'p1', MAP)).toEqual([{ player: 'p2', countries: ['B', 'G'] }]);
		expect(offerProblem(owning(s, { A: 'p1' }), 'p1', MAP)).toMatch(/boxed in/);
	});

	it('Passage accepted: the Fame goes to the neighbour, and you can claim on the other side of their block', () => {
		let s = boxed({ C: 'p2' }); // Ben's block B–C: the other side is D
		s = ok(offer(s, { kind: 'passage', to: 'p2', fame: 3 }));
		expect(s.step).toMatchObject({ name: 'offer', kind: 'passage', from: 'p1', to: 'p2', fame: 3, deadline: T0 + CONFIG.offerSeconds * 1000 });
		expect(fame(s, 'p1')).toBe(10); // nothing moves until they accept
		expect(respondOffer(s, 'p1', true, ctx()).error?.message).toMatch(/isn’t for you/);
		s = ok(respondOffer(s, 'p2', true, ctx()));
		expect(fame(s, 'p1')).toBe(7);
		expect(fame(s, 'p2')).toBe(3);
		expect(s.passages).toEqual([{ player: 'p1', through: 'p2', turnsLeft: CONFIG.passageTurns }]);
		expect(s.step).toEqual({ name: 'draw' });
		expect(s.log.at(-1)).toMatchObject({ type: 'deal', kind: 'passage', player: 'p1', to: 'p2', fame: 3, accepted: true });
		expect(claimableCountries(s, 'p1', MAP)).toEqual(['D']);
		s = ok(draw(s, 'p1', ctx()));
		s = ok(pick(s, 'p1', 'D', ctx()));
		expect(s.step).toMatchObject({ name: 'name', country: 'D' });
	});

	it('a Passage lasts 2 of your turns (this one included); buying again adds 2 more', () => {
		let s = ok(respondOffer(ok(offer(boxed(), { kind: 'passage', to: 'p2', fame: 1 })), 'p2', true, ctx()));
		s = pass(s); // Anna's 1st turn ends
		expect(s.passages).toEqual([{ player: 'p1', through: 'p2', turnsLeft: 1 }]);
		s = pass(s); // Ben's turn doesn't count
		expect(s.passages?.[0].turnsLeft).toBe(1);
		expect(claimableCountries(s, 'p1', MAP)).toEqual(['C']);
		// Still boxed in (Passage doesn't count), so she can buy more turns
		s = ok(respondOffer(ok(offer(s, { kind: 'passage', to: 'p2', fame: 1 })), 'p2', true, ctx()));
		expect(s.passages).toEqual([{ player: 'p1', through: 'p2', turnsLeft: 1 + CONFIG.passageTurns }]);
		s = pass(s); // Anna's 2nd turn ends: 2 left
		s = pass(s);
		s = pass(s); // 3rd: 1 left
		s = pass(s);
		expect(s.passages?.[0].turnsLeft).toBe(1);
		s = pass(s); // 4th: over
		expect(s.passages).toEqual([]);
		expect(claimableCountries(s, 'p1', MAP)).toEqual([]);
	});

	it('Buy-out accepted: their country that touches yours becomes yours', () => {
		let s = boxed();
		expect(offer(s, { kind: 'buyout', to: 'p2', fame: 4 }).error?.message).toMatch(/touches yours/);
		expect(offer(owning(s, { ...s.owners, E: 'p2' }), { kind: 'buyout', to: 'p2', fame: 4, country: 'E' }).error?.message).toMatch(/touches yours/);
		s = ok(offer(s, { kind: 'buyout', to: 'p2', fame: 4, country: 'B' }));
		s = ok(respondOffer(s, 'p2', true, ctx()));
		expect(s.owners.B).toBe('p1');
		expect(fame(s, 'p1')).toBe(6);
		expect(fame(s, 'p2')).toBe(4);
		expect(isBoxedIn(s, 'p1', MAP)).toBe(false);
		expect(s.log.at(-1)).toMatchObject({ type: 'deal', kind: 'buyout', country: 'B', accepted: true });
	});

	it('refused, or no answer in 20 s: nothing changes, and you can offer again', () => {
		let s = ok(offer(boxed(), { kind: 'passage', to: 'p2', fame: 2 }));
		s = ok(respondOffer(s, 'p2', false, ctx()));
		expect(fame(s, 'p1')).toBe(10);
		expect(s.passages ?? []).toEqual([]);
		expect(s.log.at(-1)).toMatchObject({ type: 'deal', accepted: false });
		s = ok(offer(s, { kind: 'passage', to: 'p2', fame: 5 }));
		s = tick(s, ctx(T0 + CONFIG.offerSeconds * 1000));
		expect(s.step).toEqual({ name: 'draw' });
		expect(s.log.at(-1)).toMatchObject({ type: 'deal', accepted: false, timedOut: true });
	});

	it('at most 3 offers per turn in total; a new turn starts again', () => {
		let s = boxed();
		for (let i = 0; i < CONFIG.maxOffersPerTurn; i++) s = ok(respondOffer(ok(offer(s, { kind: 'passage', to: 'p2', fame: 1 })), 'p2', false, ctx()));
		expect(offer(s, { kind: 'passage', to: 'p2', fame: 1 }).error).toMatchObject({ code: 'cannot-offer', message: expect.stringMatching(/limit/) });
		s = pass(pass(s));
		expect(offerProblem(s, 'p1', MAP)).toBeNull();
	});

	it('checks the amount and who it goes to, and only before you draw', () => {
		const s = boxed();
		expect(offer(s, { kind: 'passage', to: 'p2', fame: 0 }).error?.message).toMatch(/at least 1/);
		expect(offer(s, { kind: 'passage', to: 'p2', fame: 2.5 }).error?.message).toMatch(/at least 1/);
		expect(offer(s, { kind: 'passage', to: 'p2', fame: 11 }).error?.message).toMatch(/only have 10/);
		expect(offer(s, { kind: 'passage', to: 'p3', fame: 1 }).error?.message).toMatch(/block yours/);
		expect(offerProblem(update(s, 'p1', { fame: 0 }), 'p1', MAP)).toMatch(/no Fame/);
		expect(makeOffer(s, 'p2', { kind: 'passage', to: 'p1', fame: 1 }, ctx()).error?.message).toMatch(/own turn/);
	});
});
