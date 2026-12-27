// Phase 7c (rulebook section 8, 6.4 Alliance and Betrayal, 7.6 Blitz). Owner decisions:
//   - 8.1: the other player has 20 s to accept; no answer is a refusal; the card is used up either way.
//   - 8.2 "connected": claim next to your ally's countries, attack countries that border them,
//     and the combined chain counts for 8.3. Your own chain stays your own.
//   - 8.3: checked when the time runs out (not straight away).
//   - Tag in: once per duel for each side, on your ally's go; a fresh timer in a duel.
//   - Betrayal: always a duel, +15 s per answer for both players.
//   - Blitz: 4 categories (no Friends & Family) in 60 s; a rejected name can be tried again;
//     the clock stops while an answer is checked; −10 s per defence level (and Reinforcements),
//     at least 20 s; Veterans +5 s per category.
import { describe, expect, it } from 'vitest';
import { CATEGORIES, CONFIG, type Category, type WildcardId } from '../shared/config';
import {
	allyOf,
	attack,
	attackTargets,
	blitzSeconds,
	blockingNeighbours,
	buy,
	canPlayWildcard,
	chooseBlitzCategory,
	claimableCountries,
	computeResult,
	createGame,
	DEFAULT_SETTINGS,
	draw,
	endAlliance,
	getPlayer,
	giveUp,
	isBoxedIn,
	playWildcard,
	resolveCheck,
	respondAlliance,
	settingsProblem,
	submitName,
	tagIn,
	tagInProblem,
	tick,
	wildcardTargets,
	type Ctx,
	type GameState,
	type MapData,
	type Outcome,
	type Settings,
} from '../shared/engine';

/** A — B — C — D — E — F,  plus G next to A. */
const MAP: MapData = {
	codes: ['A', 'B', 'C', 'D', 'E', 'F', 'G'],
	neighbours: { A: ['B', 'G'], B: ['A', 'C'], C: ['B', 'D'], D: ['C', 'E'], E: ['D', 'F'], F: ['E'], G: ['A'] },
};
const T0 = 4_000_000;
const catR = (c: Category) => CONFIG.wildcardChance + CONFIG.categoryChance * CATEGORIES.indexOf(c) + 0.01;
const ctx = (now = T0, rng: () => number = () => 0, map: MapData = MAP): Ctx => ({ map, rng, now });

function newGame(settings: Partial<Settings> = {}): GameState {
	return createGame(
		[
			{ name: 'Anna', colour: '#1' },
			{ name: 'Ben', colour: '#2' },
			{ name: 'Cleo', colour: '#3' },
		],
		{ ...DEFAULT_SETTINGS, ...settings },
		{ rng: () => 0.999, now: T0 },
	).state!;
}
function ok(o: Outcome): GameState {
	if (o.error) throw new Error(`${o.error.code}: ${o.error.message}`);
	return o.state;
}
const update = (s: GameState, id: string, change: Partial<GameState['players'][number]>): GameState => ({
	...s,
	players: s.players.map((p) => (p.id === id ? { ...p, ...change } : p)),
});
const give = (s: GameState, id: string, ...cards: WildcardId[]) => update(s, id, { hand: [...getPlayer(s, id).hand, ...cards] });
const fame = (s: GameState, id: string) => getPlayer(s, id).fame;

/** Anna (p1) owns A, B; Ben (p2) owns C, E; Cleo (p3) owns G. Peace is over, 20 Fame each, Anna's turn. */
function war(extra: Partial<GameState> = {}, settings: Partial<Settings> = {}): GameState {
	const s = newGame(settings);
	return {
		...s,
		owners: { A: 'p1', B: 'p1', C: 'p2', E: 'p2', G: 'p3' },
		players: s.players.map((p) => ({ ...p, fame: 20, turnsTaken: CONFIG.peaceTurnsPerPlayer })),
		...extra,
	};
}
const allied = (pair: [string, string], extra: Partial<GameState> = {}, settings: Partial<Settings> = {}) => war({ alliances: [pair], ...extra }, settings);
const pauseOver = (s: GameState, now = T0 + CONFIG.shieldSeconds * 1000) => tick(s, ctx(now));
function answer(s: GameState, person: string, accepted: boolean, now = T0 + 10_000): GameState {
	const actor = s.step.name === 'name' ? s.step.actor! : '';
	s = ok(submitName(s, actor, person, ctx(now)));
	return ok(resolveCheck(s, actor, accepted, ctx(now)));
}

// ---------- 8.1 Making an alliance ----------

describe('8.1 the Alliance wildcard', () => {
	it('offers an alliance; they accept; then Anna plays normally', () => {
		let s = give(war(), 'p1', 'alliance');
		expect(wildcardTargets(s, 'p1', 'alliance', MAP).players).toEqual(['p2', 'p3']);
		s = ok(playWildcard(s, 'p1', 'alliance', ctx(), { player: 'p2' }));
		expect(s.step).toMatchObject({ name: 'alliance', from: 'p1', to: 'p2' });
		expect(getPlayer(s, 'p1').hand).toEqual([]);
		// Only Ben answers.
		expect(respondAlliance(s, 'p3', true, ctx()).error?.code).toBe('not-your-turn');
		expect(respondAlliance(s, 'p1', true, ctx()).error?.code).toBe('not-your-turn');
		s = ok(respondAlliance(s, 'p2', true, ctx()));
		expect(s.alliances).toEqual([['p1', 'p2']]);
		expect(allyOf(s, 'p2')).toBe('p1');
		expect(s.step.name).toBe('draw');
		expect(s.log.at(-1)).toMatchObject({ type: 'alliance', player: 'p1', to: 'p2', accepted: true });
		// Then play normally: a draw, no second wildcard.
		expect(canPlayWildcard(give(s, 'p1', 'spy'), 'p1', 'spy', MAP, T0)).toMatch(/already played/);
		expect(ok(draw(s, 'p1', ctx(T0, () => catR('athletes')))).step.name).toBe('pick');
	});

	it('a refusal (or no answer in 20 s) uses the card up anyway', () => {
		let s = ok(playWildcard(give(war(), 'p1', 'alliance'), 'p1', 'alliance', ctx(), { player: 'p3' }));
		const refused = ok(respondAlliance(s, 'p3', false, ctx()));
		expect(refused.alliances).toEqual([]);
		expect(getPlayer(refused, 'p1').hand).toEqual([]);
		expect(refused.step.name).toBe('draw');
		s = tick(s, ctx(T0 + CONFIG.allianceOfferSeconds * 1000));
		expect(s.alliances).toEqual([]);
		expect(s.log.at(-1)).toMatchObject({ type: 'alliance', accepted: false, timedOut: true });
	});

	it('one alliance at a time: not while you’re in one, and not with someone in one', () => {
		const s = give(give(allied(['p1', 'p2']), 'p1', 'alliance'), 'p3', 'alliance');
		expect(canPlayWildcard(s, 'p1', 'alliance', MAP, T0)).toMatch(/already in an alliance/);
		const cleo = { ...s, turnIndex: s.turnOrder.indexOf('p3') };
		expect(wildcardTargets(cleo, 'p3', 'alliance', MAP).players).toEqual([]);
		expect(canPlayWildcard(cleo, 'p3', 'alliance', MAP, T0)).toMatch(/Every other player/);
	});

	it('works during the peace period (it takes nothing from anyone)', () => {
		const s = give(newGame(), 'p1', 'alliance');
		const anna = { ...s, turnIndex: s.turnOrder.indexOf('p1') };
		expect(canPlayWildcard(anna, 'p1', 'alliance', MAP, T0)).toBeNull();
	});
});

// ---------- 8.2 While you're allies ----------

describe('8.2 allies can’t Attack, Revolution, Swap or Sabotage each other', () => {
	it('no attacks on your ally (Fame, Attack, Navy, the free attack)', () => {
		const s = allied(['p1', 'p2']);
		expect(attackTargets(s, 'p1', MAP)).toEqual(['G']);
		expect(attackTargets(s, 'p1', MAP, 'navy')).toEqual(['G']);
		expect(attack(s, 'p1', 'C', ctx()).error?.code).toBe('cannot-attack');
	});

	it('no Revolution or Swap on your ally’s countries', () => {
		const s = allied(['p1', 'p2']);
		expect(wildcardTargets(s, 'p1', 'revolution', MAP).countries).toEqual(['G']);
		expect(wildcardTargets(s, 'p1', 'swap', MAP).countries).toEqual(['G']);
	});

	it('no Sabotage when the next player is your ally; Embargo is still allowed', () => {
		let s = allied(['p1', 'p2']);
		// Put Ben next after Anna.
		s = { ...s, turnOrder: ['p1', 'p2', 'p3'], turnIndex: 0 };
		s = give(s, 'p1', 'sabotage', 'embargo');
		expect(canPlayWildcard(s, 'p1', 'sabotage', MAP, T0)).toMatch(/ally/);
		expect(canPlayWildcard(s, 'p1', 'embargo', MAP, T0)).toBeNull();
		expect(canPlayWildcard({ ...s, alliances: [] }, 'p1', 'sabotage', MAP, T0)).toBeNull();
	});
});

describe('8.2 your countries count as connected to your ally’s', () => {
	it('you may claim free countries next to your ally’s', () => {
		const owners = { A: 'p1', B: 'p1', E: 'p2', G: 'p3' };
		expect(claimableCountries(war({ owners }), 'p1', MAP)).toEqual(['C']);
		expect(claimableCountries(allied(['p1', 'p2'], { owners }), 'p1', MAP).sort()).toEqual(['C', 'D', 'F']);
	});

	it('you may attack countries that border your ally’s', () => {
		const owners = { A: 'p1', B: 'p1', E: 'p2', F: 'p3' };
		expect(attackTargets(war({ owners }), 'p1', MAP)).toEqual([]);
		expect(attackTargets(allied(['p1', 'p2'], { owners }), 'p1', MAP)).toEqual(['F']);
	});

	it('4.8: your ally doesn’t box you in, and isn’t a blocking neighbour', () => {
		const owners = { A: 'p1', B: 'p1', C: 'p2', G: 'p3' };
		expect(isBoxedIn(war({ owners }), 'p1', MAP)).toBe(true);
		expect(isBoxedIn(allied(['p1', 'p2'], { owners }), 'p1', MAP)).toBe(false);
		expect(blockingNeighbours(allied(['p1', 'p2'], { owners }), 'p1', MAP).map((n) => n.player)).toEqual(['p3']);
	});
});

describe('8.2 tag in: once per duel, answer for your ally', () => {
	// Ben and Cleo are allies; Anna attacks Ben's C. The duel is Athletes.
	const start = () => pauseOver(ok(attack(allied(['p2', 'p3']), 'p1', 'C', ctx())));

	it('on your ally’s go, you give the answer; it counts for them and goes in your names box', () => {
		let s = start();
		expect(tagInProblem(s, 'p3')).toMatch(/only tag in for your ally/); // Anna's go first
		s = answer(s, 'Usain Bolt', true);
		expect(s.step).toMatchObject({ actor: 'p2', purpose: 'duel' });
		expect(tagInProblem(s, 'p1')).toMatch(/only tag in for your ally/);
		s = ok(tagIn(s, 'p3', ctx(T0 + 12_000)));
		expect(s.step).toMatchObject({ name: 'name', actor: 'p3', for: 'p2', deadline: T0 + 12_000 + CONFIG.duelSeconds * 1000 });
		expect(s.log.at(-1)).toMatchObject({ type: 'tagged', player: 'p3', for: 'p2' });
		s = answer(s, 'Pelé', true, T0 + 13_000);
		expect(getPlayer(s, 'p3').names).toContain('Pelé');
		expect(s.attack?.names.at(-1)).toEqual({ player: 'p2', person: 'Pelé', by: 'p3' });
		// Anna's go again, then Ben's: Cleo has used her tag-in.
		s = answer(s, 'Serena Williams', true, T0 + 14_000);
		expect(tagInProblem(s, 'p3')).toMatch(/Once per duel/);
	});

	it('a rejected tag-in answer loses the duel for the ally', () => {
		let s = answer(start(), 'Usain Bolt', true);
		s = ok(tagIn(s, 'p3', ctx(T0 + 12_000)));
		s = answer(s, 'Nobody', false, T0 + 13_000);
		expect(s.owners.C).toBe('p1');
		expect(s.log.find((e) => e.type === 'attack-result')).toMatchObject({ winner: 'p1', loser: 'p2' });
	});
});

// ---------- 8.3 Winning together ----------

describe('8.3 allies with a combined chain of 15 win together (when the time runs out)', () => {
	// A line of 20 countries: L1 — L2 — … — L20.
	const codes = Array.from({ length: 20 }, (_, i) => `L${i + 1}`);
	const LINE: MapData = {
		codes,
		neighbours: Object.fromEntries(codes.map((c, i) => [c, [codes[i - 1], codes[i + 1]].filter(Boolean) as string[]])),
	};
	/** Anna owns L1–L8, Ben L9–L15 (a combined chain of 15), Cleo L16–L20 is the biggest… not quite: Anna is. */
	const owners = Object.fromEntries(codes.map((c, i) => [c, i < 8 ? 'p1' : i < 15 ? 'p2' : 'p3']));

	it('the allies both win, ahead of the Empire Score ranking', () => {
		const s = allied(['p2', 'p3'], { owners });
		// Ben L9–L15 (7) + Cleo L16–L20 (5) = 12: not enough, Anna (8) wins alone.
		expect(computeResult(s, LINE).winners).toEqual(['p1']);
		const more = { ...s, owners: { ...owners, L6: 'p2', L7: 'p2', L8: 'p2' } };
		const result = computeResult(more, LINE);
		expect(result.winners.sort()).toEqual(['p2', 'p3']);
		expect(result.alliances).toEqual([{ players: ['p2', 'p3'], chain: 15 }]);
	});

	it('not straight away: the game goes on until the time runs out', () => {
		const { L16: _, ...free } = owners; // L16 is free, next to Ben's L15
		let s = allied(['p1', 'p2'], { owners: free });
		s = ok(draw(s, 'p1', ctx(T0, () => catR('athletes'), LINE)));
		expect(s.step.name).toBe('pick'); // a combined chain of 15, and still playing
		s = { ...s, step: { name: 'draw' }, turnEffects: { ...s.turnEffects, claimsLeft: 1 } };
		s = tick(s, ctx(s.endsAt, () => 0, LINE));
		expect(s.timeUp).toBe(true);
		s = ok(draw(s, 'p1', ctx(s.endsAt + 1, () => 0.05, LINE))); // a wildcard: the turn (the last one) ends
		expect(s.step.name).toBe('over');
		expect(s.result?.winners.sort()).toEqual(['p1', 'p2']); // Anna L1–L8 + Ben L9–L15
	});
});

// ---------- 8.4 Ending it ----------

describe('8.4 ending an alliance', () => {
	it('peacefully, at the start of your own turn; then play as usual', () => {
		const s = allied(['p1', 'p2']);
		expect(endAlliance(s, 'p2', ctx()).error?.message).toMatch(/your own turn/);
		const ended = ok(endAlliance(s, 'p1', ctx()));
		expect(ended.alliances).toEqual([]);
		expect(ended.log.at(-1)).toMatchObject({ type: 'alliance-ended', player: 'p1', other: 'p2' });
		expect(ended.step.name).toBe('draw');
		expect(endAlliance({ ...s, step: { name: 'pick', category: 'athletes' } }, 'p1', ctx()).error?.message).toMatch(/before you draw/);
		expect(endAlliance(war(), 'p1', ctx()).error?.message).toMatch(/aren’t in an alliance/);
	});
});

describe('6.4 Betrayal: end the alliance and duel your former ally (+15 s per answer)', () => {
	it('any of their countries; the alliance ends; a duel with 30 s per answer for both', () => {
		let s = give(allied(['p1', 'p2']), 'p1', 'betrayal');
		// E doesn't border Anna's countries, but allies' countries count as connected.
		expect(wildcardTargets(s, 'p1', 'betrayal', MAP).countries?.sort()).toEqual(['C', 'E']);
		s = ok(playWildcard(s, 'p1', 'betrayal', ctx(), { country: 'E' }));
		expect(s.alliances).toEqual([]);
		expect(s.log.at(-1)).toMatchObject({ type: 'alliance-ended', player: 'p1', other: 'p2', betrayal: true });
		expect(s.attack).toMatchObject({ attacker: 'p1', defender: 'p2', country: 'E', via: 'betrayal', cost: 0, bonusSeconds: 15 });
		s = pauseOver(s);
		const per = (CONFIG.duelSeconds + CONFIG.betrayalExtraSeconds) * 1000;
		expect(s.step).toMatchObject({ name: 'name', actor: 'p1', purpose: 'duel', deadline: T0 + CONFIG.shieldSeconds * 1000 + per });
		s = answer(s, 'Usain Bolt', true);
		expect(s.step).toMatchObject({ actor: 'p2', deadline: T0 + 10_000 + per });
	});

	it('needs an alliance; not during the peace period; Fortress protects', () => {
		expect(canPlayWildcard(give(war(), 'p1', 'betrayal'), 'p1', 'betrayal', MAP, T0)).toMatch(/aren’t in one/);
		const peace = allied(['p1', 'p2']);
		const p = give({ ...peace, players: peace.players.map((x) => ({ ...x, turnsTaken: 0 })) }, 'p1', 'betrayal');
		expect(canPlayWildcard(p, 'p1', 'betrayal', MAP, T0)).toMatch(/peace period/);
		const fort = give(allied(['p1', 'p2'], { fortresses: { C: { owner: 'p2', roundsLeft: 2 }, E: { owner: 'p2', roundsLeft: 2 } } }), 'p1', 'betrayal');
		expect(canPlayWildcard(fort, 'p1', 'betrayal', MAP, T0)).toMatch(/Fortress/);
	});

	it('is always a duel, also in a Blitz room', () => {
		let s = give(allied(['p1', 'p2'], {}, { attackStyle: 'blitz' }), 'p1', 'betrayal');
		s = pauseOver(ok(playWildcard(s, 'p1', 'betrayal', ctx(), { country: 'C' })));
		expect(s.step).toMatchObject({ purpose: 'duel' });
		expect(s.attack?.blitz).toBeUndefined();
	});
});

// ---------- 7.6 Blitz ----------

describe('7.6 Blitz (room setting)', () => {
	const blitzRoom = (extra: Partial<GameState> = {}) => war(extra, { attackStyle: 'blitz' });
	const T1 = T0 + CONFIG.shieldSeconds * 1000;
	const start = (s = blitzRoom()) => pauseOver(ok(attack(s, 'p1', 'C', ctx())));

	it('the setting is Duel (default) or Blitz', () => {
		expect(DEFAULT_SETTINGS.attackStyle).toBe('duel');
		expect(settingsProblem({ ...DEFAULT_SETTINGS, attackStyle: 'blitz' })).toBeNull();
		expect(settingsProblem({ ...DEFAULT_SETTINGS, attackStyle: 'melee' as never })).toMatch(/Duel or Blitz/);
	});

	it('the attacker names one person for each of the 4 categories (not Friends & Family) in 60 s; all 4 wins', () => {
		let s = start();
		expect(s.attack?.blitz).toMatchObject({ done: [], seconds: 60 });
		expect(s.step).toMatchObject({ name: 'name', purpose: 'blitz', actor: 'p1', category: 'athletes', deadline: T1 + 60_000 });
		const people = ['Usain Bolt', 'Marie Curie', 'Beyoncé', 'Sherlock Holmes'];
		let t = T1;
		for (const [i, person] of people.entries()) {
			expect(s.step).toMatchObject({ category: CONFIG.blitzCategories[i] });
			t += 5_000;
			s = answer(s, person, true, t);
		}
		expect(s.owners.C).toBe('p1');
		expect(s.log.findLast((e) => e.type === 'attack-result')).toMatchObject({ winner: 'p1', blitz: true });
		expect(CONFIG.blitzCategories).not.toContain('friends-family');
	});

	it('the clock stops while an answer is checked; a rejected name can be tried again', () => {
		let s = start();
		s = ok(submitName(s, 'p1', 'Usain Bolt', ctx(T1 + 10_000))); // 50 s left
		s = ok(resolveCheck(s, 'p1', true, ctx(T1 + 40_000))); // the check took 30 s
		expect(s.step).toMatchObject({ category: 'history-science', deadline: T1 + 40_000 + 50_000 });
		s = ok(submitName(s, 'p1', 'Nobody', ctx(T1 + 45_000)));
		s = ok(resolveCheck(s, 'p1', false, ctx(T1 + 46_000)));
		expect(s.step).toMatchObject({ name: 'name', category: 'history-science', deadline: T1 + 46_000 + 45_000 });
		expect(s.log.at(-1)).toMatchObject({ type: 'blitz-miss', category: 'history-science', person: 'Nobody' });
	});

	it('time runs out (or giving up): the attacker loses and pays reparations', () => {
		let s = start();
		s = tick(s, ctx(T1 + 60_000));
		expect(s.owners.C).toBe('p2');
		expect(s.log.findLast((e) => e.type === 'attack-result')).toMatchObject({ winner: 'p2', reason: 'time', reparations: CONFIG.reparationsFame });
		const quit = ok(giveUp(start(), 'p1', ctx(T1 + 1000)));
		expect(quit.log.findLast((e) => e.type === 'attack-result')).toMatchObject({ winner: 'p2', reason: 'passed' });
	});

	it('the attacker can switch to a category still to do', () => {
		let s = start();
		s = ok(chooseBlitzCategory(s, 'p1', 'fictional', ctx(T1 + 1000)));
		expect(s.step).toMatchObject({ category: 'fictional', deadline: T1 + 60_000 });
		s = answer(s, 'Sherlock Holmes', true, T1 + 2000);
		expect(s.step).toMatchObject({ category: 'athletes' });
		expect(chooseBlitzCategory(s, 'p1', 'fictional', ctx(T1 + 3000)).error).toBeDefined();
		expect(chooseBlitzCategory(s, 'p1', 'friends-family', ctx(T1 + 3000)).error).toBeDefined();
		expect(chooseBlitzCategory(s, 'p2', 'celebrities', ctx(T1 + 3000)).error?.code).toBe('not-your-turn');
	});

	it('defences: −10 s per level, at least 20 s; Veterans +5 s per category; no Scouts pick', () => {
		expect(blitzSeconds(0, false)).toEqual({ baseSeconds: 60, seconds: 60 });
		expect(blitzSeconds(1, false).seconds).toBe(50);
		expect(blitzSeconds(3, false).seconds).toBe(30);
		expect(blitzSeconds(5, false).seconds).toBe(20);
		expect(blitzSeconds(0, true).seconds).toBe(80);
		let s = start(blitzRoom({ defences: { C: 2 } }));
		expect(s.step).toMatchObject({ deadline: T1 + 40_000 });
		s = start(update(blitzRoom(), 'p1', { upgrades: ['veterans', 'scouts'] }));
		expect(s.step).toMatchObject({ name: 'name', purpose: 'blitz', deadline: T1 + 80_000 });
	});

	it('Reinforcements take 10 s off the attacker’s clock (not below 20 s)', () => {
		let s = start(blitzRoom({ defences: { C: 1 } }));
		s = ok(buy(s, 'p2', 'reinforcements', ctx(T1 + 5_000)));
		expect(fame(s, 'p2')).toBe(20 - CONFIG.reinforcementsFame);
		expect(s.step).toMatchObject({ deadline: T1 + 50_000 - 10_000 });
		expect(s.attack?.blitz).toMatchObject({ baseSeconds: 40 });
		const castle = start(blitzRoom({ defences: { C: 3 } }));
		expect(castle.step).toMatchObject({ deadline: T1 + 30_000 });
		const min = { ...castle, attack: { ...castle.attack!, blitz: { ...castle.attack!.blitz!, baseSeconds: 20 } } };
		expect(buy(min, 'p2', 'reinforcements', ctx(T1)).error?.message).toMatch(/shortest Blitz time/);
	});

	it('the attacker’s ally can tag in for one answer; the clock keeps running', () => {
		let s = start(war({ alliances: [['p1', 'p3']] }, { attackStyle: 'blitz' }));
		s = ok(tagIn(s, 'p3', ctx(T1 + 5_000)));
		expect(s.step).toMatchObject({ actor: 'p3', for: 'p1', deadline: T1 + 60_000 });
		s = answer(s, 'Usain Bolt', true, T1 + 6_000);
		expect(s.step).toMatchObject({ actor: 'p1', category: 'history-science' });
		expect(s.step.name === 'name' && s.step.for).toBeFalsy();
		expect(getPlayer(s, 'p3').names).toEqual(['Usain Bolt']);
		expect(tagInProblem(s, 'p3')).toMatch(/Once per duel/);
	});

	it('a Duel room still duels', () => {
		const s = pauseOver(ok(attack(war(), 'p1', 'C', ctx())));
		expect(s.step).toMatchObject({ purpose: 'duel' });
	});
});
