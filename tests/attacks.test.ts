// Phase 7b (rulebook sections 7 and 9.3–9.5, 9.7): attacks, duels, upgrades, defences,
// the Attack and Navy wildcards, and Fortress/Shield against attacks. Owner decisions:
//   - A duel never uses Friends & Family (drawn again).
//   - Skips are used automatically when the defender fails (rejected, time, giving up).
//   - Reinforcements: 2 Fame, the defender, once per duel.
//   - Shield cancels an attack; the Fame or card is spent and the turn ends.
//   - A Castle costs 3 Fame extra to attack, also with the Attack or Navy wildcard.
//   - Defences belong to the country: Swap and Buy-out keep them, Revolution removes them.
//   - Blitzkrieg: up to 2 attacks as the turn's action. Veterans: +5 s on the attacker's answers.
import { describe, expect, it } from 'vitest';
import { CATEGORIES, CONFIG, type Category, type WildcardId } from '../shared/config';
import {
	attack,
	attackCost,
	attackProblem,
	attackTargets,
	buy,
	canPlayWildcard,
	chooseScoutCategory,
	createGame,
	currentPlayerId,
	DEFAULT_SETTINGS,
	draw,
	endTurnAfterAttack,
	fameIncome,
	getPlayer,
	giveUp,
	passTurn,
	playWildcard,
	resolveCheck,
	shopProblem,
	submitName,
	tick,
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
function rngFrom(...values: number[]): () => number {
	let i = 0;
	return () => values[Math.min(i++, values.length - 1)];
}
const ctx = (now = T0, rng: () => number = () => 0): Ctx => ({ map: MAP, rng, now });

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
const fame = (s: GameState, id: string) => getPlayer(s, id).fame;
const give = (s: GameState, id: string, ...cards: WildcardId[]) => update(s, id, { hand: [...getPlayer(s, id).hand, ...cards] });

/**
 * Anna (p1) owns A, B; Ben (p2) owns C, E; Cleo (p3) owns G. Peace is over,
 * everyone has 20 Fame, Anna's turn. Anna can attack C (next to B) and G (next to A).
 */
function war(extra: Partial<GameState> = {}): GameState {
	const s = newGame();
	return {
		...s,
		owners: { A: 'p1', B: 'p1', C: 'p2', E: 'p2', G: 'p3' },
		players: s.players.map((p) => ({ ...p, fame: 20, turnsTaken: CONFIG.peaceTurnsPerPlayer })),
		...extra,
	};
}
/** The Shield pause runs out (nobody plays Shield). */
const pauseOver = (s: GameState, c: Ctx = ctx(T0 + CONFIG.shieldSeconds * 1000)) => tick(s, c);
/** Whoever's go it is in the duel answers, and the check says yes or no. */
function duelAnswer(s: GameState, person: string, accepted: boolean, now = T0 + 10_000): GameState {
	const actor = s.step.name === 'name' ? s.step.actor! : '';
	s = ok(submitName(s, actor, person, ctx(now)));
	return ok(resolveCheck(s, actor, accepted, ctx(now)));
}
/** Anna attacks C with Fame and the duel starts (Athletes). */
const duel = (s = war()) => pauseOver(ok(attack(s, 'p1', 'C', ctx())));

// ---------- Who you can attack (7.1, 7.2) ----------

describe('7.1–7.2 who you can attack', () => {
	it('not during the peace period; test mode has none', () => {
		const peace = { ...war(), players: war().players.map((p) => ({ ...p, turnsTaken: 0 })) };
		expect(attack(peace, 'p1', 'C', ctx()).error?.code).toBe('peace-period');
		expect(attackProblem({ ...peace, settings: { ...peace.settings, testMode: true } }, 'p1', MAP)).toBeNull();
	});

	it('only another player’s country that borders yours (land or sea route)', () => {
		const s = war();
		expect(attackTargets(s, 'p1', MAP).sort()).toEqual(['C', 'G']);
		expect(attack(s, 'p1', 'E', ctx()).error?.message).toMatch(/next to yours/);
		expect(attack(s, 'p1', 'B', ctx()).error?.code).toBe('cannot-attack'); // your own
	});

	it('the Navy upgrade reaches countries that don’t border yours', () => {
		const s = update(war(), 'p1', { upgrades: ['navy'] });
		expect(attackTargets(s, 'p1', MAP).sort()).toEqual(['C', 'E', 'G']);
	});

	it('Fortress protects against attacks', () => {
		const s = war({ fortresses: { C: { owner: 'p2', roundsLeft: 2 } } });
		expect(attackTargets(s, 'p1', MAP)).toEqual(['G']);
	});

	it('only on your own turn, at its start, once (an attack is the turn’s action)', () => {
		let s = war();
		expect(attack(s, 'p2', 'B', ctx()).error?.message).toMatch(/own turn/);
		expect(attackProblem({ ...s, step: { name: 'pick', category: 'athletes' } }, 'p1', MAP)).toMatch(/instead of drawing/);
		s = give(s, 'p1', 'passport');
		s = ok(playWildcard(s, 'p1', 'passport', ctx()));
		expect(attackProblem(s, 'p1', MAP)).toMatch(/claim instead/);
	});
});

// ---------- Cost (9.4, 9.5) ----------

describe('9.4 what an attack costs', () => {
	it('3 Fame; not enough Fame, no attack', () => {
		let s = ok(attack(war(), 'p1', 'C', ctx()));
		expect(fame(s, 'p1')).toBe(17);
		expect(s.log.at(-1)).toMatchObject({ type: 'attack', player: 'p1', defender: 'p2', country: 'C', via: 'fame', cost: 3 });
		s = update(war(), 'p1', { fame: 2 });
		expect(attackProblem(s, 'p1', MAP)).toMatch(/costs 3 Fame/);
	});

	it('a Castle costs 3 Fame extra, also with the Attack wildcard', () => {
		const s = war({ defences: { C: 3 } });
		expect(attackCost(s, 'C', 'fame')).toBe(6);
		expect(attackCost(s, 'C', 'attack')).toBe(3);
		expect(attackCost(s, 'G', 'attack')).toBe(0);
		const after = ok(playWildcard(give(s, 'p1', 'attack'), 'p1', 'attack', ctx(), { country: 'C' }));
		expect(fame(after, 'p1')).toBe(17);
	});
});

// ---------- The Attack and Navy wildcards ----------

describe('the Attack and Navy wildcards', () => {
	it('Attack: a free attack on a country next to yours; replaces your turn', () => {
		let s = give(war(), 'p1', 'attack');
		expect(canPlayWildcard(s, 'p1', 'attack', MAP, T0)).toBeNull();
		expect(playWildcard(s, 'p1', 'attack', ctx(), { country: 'E' }).error?.message).toMatch(/highlighted/);
		s = ok(playWildcard(s, 'p1', 'attack', ctx(), { country: 'C' }));
		expect(fame(s, 'p1')).toBe(20);
		expect(getPlayer(s, 'p1').hand).toEqual([]);
		expect(s.step).toMatchObject({ name: 'shield', action: 'attack', country: 'C', owner: 'p2' });
		expect(s.attack).toMatchObject({ attacker: 'p1', defender: 'p2', via: 'attack', cost: 0 });
	});

	it('Navy: anywhere, even a country that doesn’t border yours', () => {
		let s = give(war(), 'p1', 'navy');
		s = ok(playWildcard(s, 'p1', 'navy', ctx(), { country: 'E' }));
		expect(s.attack).toMatchObject({ country: 'E', via: 'navy', cost: 0 });
	});

	it('not during the peace period', () => {
		const s = give({ ...war(), players: war().players.map((p) => ({ ...p, turnsTaken: 0 })) }, 'p1', 'attack');
		expect(canPlayWildcard(s, 'p1', 'attack', MAP, T0)).toMatch(/peace period/);
	});
});

// ---------- Shield against attacks ----------

describe('Shield and the 6 s pause', () => {
	it('every attack starts with the Shield pause; Shield cancels it, the Fame is spent, the turn ends', () => {
		let s = give(war(), 'p2', 'shield');
		s = ok(attack(s, 'p1', 'C', ctx()));
		expect(s.step).toMatchObject({ name: 'shield', deadline: T0 + CONFIG.shieldSeconds * 1000 });
		expect(canPlayWildcard(s, 'p2', 'shield', MAP, T0 + 1000)).toBeNull();
		s = ok(playWildcard(s, 'p2', 'shield', ctx(T0 + 1000)));
		expect(s.owners.C).toBe('p2');
		expect(fame(s, 'p1')).toBe(17);
		expect(s.attack).toBeNull();
		expect(currentPlayerId(s)).toBe('p2');
		expect(s.log.findLast((e) => e.type === 'shielded')).toMatchObject({ action: 'attack', country: 'C' });
	});
});

// ---------- The duel (7.4, 7.5) ----------

describe('7.4–7.5 the duel', () => {
	it('a category (never Friends & Family), the attacker first, 15 s per answer', () => {
		const s = duel();
		expect(s.step).toMatchObject({ name: 'name', purpose: 'duel', actor: 'p1', country: 'C', category: 'athletes', deadline: T0 + 6000 + 15_000 });
		expect(s.log.at(-1)).toMatchObject({ type: 'duel-category', category: 'athletes' });
		// Every random value gives one of the other four categories
		for (let r = 0; r < 1; r += 0.1) {
			const d = pauseOver(ok(attack(war(), 'p1', 'C', ctx())), ctx(T0 + 6000, () => r));
			expect(d.attack?.category).not.toBe('friends-family');
		}
	});

	it('answers alternate; the first rejected answer loses. Attacker wins: the country is theirs', () => {
		let s = duel();
		s = duelAnswer(s, 'Usain Bolt', true);
		expect(s.step).toMatchObject({ actor: 'p2', purpose: 'duel' });
		s = duelAnswer(s, 'Carl Lewis', true);
		expect(s.step).toMatchObject({ actor: 'p1' });
		s = duelAnswer(s, 'Jesse Owens', true);
		s = duelAnswer(s, 'Not An Athlete', false);
		expect(s.owners.C).toBe('p1');
		expect(s.attack).toBeNull();
		expect(getPlayer(s, 'p1').attacksWon).toBe(1);
		expect(getPlayer(s, 'p1').names).toEqual(['Usain Bolt', 'Jesse Owens']);
		expect(getPlayer(s, 'p2').names).toEqual(['Carl Lewis']);
		expect(s.log.findLast((e) => e.type === 'attack-result')).toMatchObject({ winner: 'p1', loser: 'p2', reason: 'rejected', country: 'C' });
		expect(currentPlayerId(s)).toBe('p2'); // the attack was Anna's action
	});

	it('no repeats, including names used earlier in the game', () => {
		let s = duel();
		s = duelAnswer(s, 'Usain Bolt', true);
		expect(submitName(s, 'p2', 'usain bolt', ctx()).error?.code).toBe('name-used');
	});

	it('defender wins (the attacker runs out of time): they keep it and take 3 Fame reparations', () => {
		let s = duel();
		s = tick(s, ctx(T0 + 6000 + 15_000));
		expect(s.owners.C).toBe('p2');
		expect(fame(s, 'p1')).toBe(20 - 3 - 3);
		expect(fame(s, 'p2')).toBe(20 + 3 + 3 + 2); // reparations, then his turn: C and E (3) and the defence won (2)
		expect(s.log.findLast((e) => e.type === 'attack-result')).toMatchObject({ winner: 'p2', loser: 'p1', reason: 'time', reparations: 3 });
	});

	it('reparations are all the attacker’s Fame if they have less than 3', () => {
		let s = duel(update(war(), 'p1', { fame: 4 })); // 1 left after paying
		s = duelAnswer(s, 'Nope', false);
		expect(fame(s, 'p1')).toBe(0);
		expect(fame(s, 'p2')).toBe(21 + 3 + 2);
	});

	it('9.2: +2 Fame for each attack or defence won, at the start of the winner’s next turn', () => {
		let s = duelAnswer(duel(), 'Nope', false); // Ben defends; his turn starts now
		const ben = fameIncome({ ...s, players: s.players.map((p) => p) }, 'p2', MAP);
		expect(ben.defences).toBe(0); // already collected: his turn has started
		expect(fame(s, 'p2')).toBe(20 + 3 + 1 + 1 + 1 + 2); // reparations, C and E (+1 each, chain 1), the defence won
		expect(getPlayer(s, 'p2').defencesWon).toBe(0);
	});

	it('giving up a go counts as a failed answer', () => {
		let s = duel();
		expect(giveUp(s, 'p2', ctx()).error?.message).toMatch(/your go/);
		s = ok(giveUp(s, 'p1', ctx()));
		expect(s.log.findLast((e) => e.type === 'attack-result')).toMatchObject({ winner: 'p2', reason: 'passed' });
	});
});

// ---------- Defences (9.5) ----------

describe('9.5 defences', () => {
	it('a Wall gives the defender 1 skip, used automatically when they fail', () => {
		let s = duel(war({ defences: { C: 1 } }));
		expect(s.attack?.skips).toBe(1);
		s = duelAnswer(s, 'Usain Bolt', true);
		s = duelAnswer(s, 'Wrong', false); // the skip is used: Anna's go
		expect(s.owners.C).toBe('p2');
		expect(s.step).toMatchObject({ actor: 'p1', purpose: 'duel' });
		expect(s.attack).toMatchObject({ skips: 0, names: [{ player: 'p1', person: 'Usain Bolt' }, { player: 'p2', skipped: true }] });
		expect(s.log.at(-1)).toMatchObject({ type: 'duel-skip', player: 'p2' });
		s = duelAnswer(s, 'Carl Lewis', true);
		s = duelAnswer(s, 'Wrong again', false); // no skip left
		expect(s.owners.C).toBe('p1');
	});

	it('the attacker never skips', () => {
		const s = duelAnswer(duel(war({ defences: { C: 2 } })), 'Wrong', false);
		expect(s.owners.C).toBe('p2');
	});

	it('a conquered country keeps its defences one level lower (a Wall disappears)', () => {
		let s = duel(war({ defences: { C: 2 } }));
		s = duelAnswer(s, 'Usain Bolt', true);
		s = duelAnswer(s, 'x', false);
		s = duelAnswer(s, 'Carl Lewis', true);
		s = duelAnswer(s, 'y', false);
		s = duelAnswer(s, 'Jesse Owens', true);
		s = duelAnswer(s, 'z', false);
		expect(s.owners.C).toBe('p1');
		expect(s.defences?.C).toBe(1);
		expect(s.log.findLast((e) => e.type === 'attack-result')).toMatchObject({ winner: 'p1', defences: 1 });
		let w = duel(war({ defences: { C: 1 } }));
		w = duelAnswer(duelAnswer(duelAnswer(duelAnswer(w, 'a', true), 'b', false), 'c', true), 'd', false);
		expect(w.owners.C).toBe('p1');
		expect(w.defences?.C).toBeUndefined();
	});

	it('Wall 4, Fort 6 more, Castle 10 more: one level at a time on your own country', () => {
		let s = war();
		expect(shopProblem(s, 'p1', 'fort')).toMatch(/with a Wall/);
		expect(buy(s, 'p1', 'wall', ctx(), 'C').error?.message).toMatch(/without defences/);
		s = ok(buy(s, 'p1', 'wall', ctx(), 'A'));
		expect(s.defences).toEqual({ A: 1 });
		expect(fame(s, 'p1')).toBe(16);
		expect(buy(s, 'p1', 'castle', ctx(), 'A').error?.message).toMatch(/with a Fort/);
		s = ok(buy(s, 'p1', 'fort', ctx(), 'A'));
		s = update(s, 'p1', { fame: 10 });
		s = ok(buy(s, 'p1', 'castle', ctx(), 'A'));
		expect(s.defences).toEqual({ A: 3 });
		expect(fame(s, 'p1')).toBe(0);
		expect(s.log.at(-1)).toMatchObject({ type: 'bought', item: 'castle', country: 'A', cost: 10 });
	});

	it('Reinforcements: the defender, during the duel, 2 Fame, 1 extra skip, once per duel', () => {
		let s = duel();
		expect(shopProblem(s, 'p1', 'reinforcements')).toMatch(/for your country/);
		s = ok(buy(s, 'p2', 'reinforcements', ctx()));
		expect(s.attack).toMatchObject({ skips: 1, reinforced: true });
		expect(fame(s, 'p2')).toBe(18);
		expect(shopProblem(s, 'p2', 'reinforcements')).toMatch(/already/);
		expect(shopProblem(war(), 'p2', 'reinforcements')).toMatch(/during a duel/);
	});

	it('Swap and Buy-out keep the defences; Revolution (the country becomes free) removes them', () => {
		let s = give(war({ defences: { C: 2 } }), 'p1', 'revolution');
		s = ok(playWildcard(s, 'p1', 'revolution', ctx(), { country: 'C' }));
		s = pauseOver(s);
		s = tick(s, ctx(T0 + 60_000)); // Ben doesn't defend: C is free
		expect(s.owners.C).toBeUndefined();
		expect(s.defences?.C).toBeUndefined();
		let w = give(war({ defences: { C: 2 } }), 'p1', 'swap');
		w = ok(playWildcard(w, 'p1', 'swap', ctx(), { country: 'C', give: 'A' }));
		w = pauseOver(w, ctx(T0 + 6000, rngFrom(catR('athletes'))));
		w = ok(resolveCheck(ok(submitName(w, 'p1', 'Swapper', ctx(T0 + 7000))), 'p1', true, ctx(T0 + 7000)));
		expect(w.owners.C).toBe('p1');
		expect(w.defences?.C).toBe(2);
	});
});

// ---------- Army upgrades (9.3) ----------

describe('9.3 army upgrades', () => {
	it('Veterans 8, Scouts 12, Blitzkrieg 18 in that order; Navy 10 any time; each once', () => {
		let s = update(war(), 'p1', { fame: 100 });
		expect(shopProblem(s, 'p1', 'scouts')).toMatch(/Veterans first/);
		expect(shopProblem(s, 'p1', 'blitzkrieg')).toMatch(/Scouts first/);
		s = ok(buy(s, 'p1', 'navy', ctx()));
		s = ok(buy(s, 'p1', 'veterans', ctx()));
		s = ok(buy(s, 'p1', 'scouts', ctx()));
		s = ok(buy(s, 'p1', 'blitzkrieg', ctx()));
		expect(getPlayer(s, 'p1').upgrades).toEqual(['navy', 'veterans', 'scouts', 'blitzkrieg']);
		expect(fame(s, 'p1')).toBe(100 - 10 - 8 - 12 - 18);
		expect(shopProblem(s, 'p1', 'veterans')).toMatch(/already have/);
	});

	it('Veterans: +5 s per answer in duels you start (the attacker’s answers)', () => {
		let s = duel(update(war(), 'p1', { upgrades: ['veterans'] }));
		expect(s.step).toMatchObject({ actor: 'p1', deadline: T0 + 6000 + 20_000 });
		s = duelAnswer(s, 'Usain Bolt', true, T0 + 7000);
		expect(s.step).toMatchObject({ actor: 'p2', deadline: T0 + 7000 + 15_000 });
	});

	it('Scouts: draw 2 categories and pick one (or the first after the time runs out)', () => {
		let s = pauseOver(ok(attack(update(war(), 'p1', { upgrades: ['veterans', 'scouts'] }), 'p1', 'C', ctx())), ctx(T0 + 6000, rngFrom(0, 0)));
		expect(s.step).toMatchObject({ name: 'scout', categories: ['athletes', 'history-science'] });
		expect(chooseScoutCategory(s, 'p2', 'athletes', ctx()).error).toBeTruthy();
		expect(chooseScoutCategory(s, 'p1', 'fictional', ctx()).error?.message).toMatch(/drawn/);
		const picked = ok(chooseScoutCategory(s, 'p1', 'history-science', ctx(T0 + 7000)));
		expect(picked.step).toMatchObject({ name: 'name', purpose: 'duel', category: 'history-science', actor: 'p1' });
		expect(picked.log.at(-1)).toMatchObject({ type: 'duel-category', scouted: true });
		s = tick(s, ctx(T0 + 6000 + CONFIG.scoutsSeconds * 1000));
		expect(s.step).toMatchObject({ name: 'name', category: 'athletes' });
	});

	it('Blitzkrieg: two attacks per turn, and no claim after attacking', () => {
		let s = update(war(), 'p1', { upgrades: ['veterans', 'scouts', 'blitzkrieg'] });
		s = pauseOver(ok(attack(s, 'p1', 'G', ctx())), ctx(T0 + 6000, rngFrom(0, 0)));
		s = ok(chooseScoutCategory(s, 'p1', 'athletes', ctx(T0 + 7000)));
		s = duelAnswer(s, 'Nope', false, T0 + 8000); // Cleo keeps G
		expect(currentPlayerId(s)).toBe('p1');
		expect(s.step).toEqual({ name: 'draw' });
		expect(draw(s, 'p1', ctx()).error?.message).toMatch(/attack again or end your turn/);
		expect(canPlayWildcard(give(s, 'p1', 'passport'), 'p1', 'passport', MAP, T0)).toMatch(/only another attack/);
		s = ok(attack(s, 'p1', 'C', ctx(T0 + 9000)));
		expect(s.turnEffects.attacks).toBe(2);
		const third = ok(endTurnAfterAttack(war({ turnEffects: { ...war().turnEffects, attacks: 1 } }), 'p1', ctx()));
		expect(currentPlayerId(third)).toBe('p2');
		expect(endTurnAfterAttack(war(), 'p1', ctx()).error?.message).toMatch(/Draw a card or attack/);
	});

	it('without Blitzkrieg, one attack and the turn ends', () => {
		const s = duelAnswer(duel(), 'Nope', false);
		expect(currentPlayerId(s)).toBe('p2');
	});
});

// ---------- 9.7 the free attack ----------

describe('9.7 no countries and none free: one free attack on a country with no defences', () => {
	it('free, anywhere, but not on a defended country', () => {
		const owners: Record<string, string> = { A: 'p2', B: 'p2', C: 'p2', D: 'p3', E: 'p3', F: 'p3', G: 'p2' };
		let s = war({ owners, defences: { D: 1 } });
		expect(attackProblem(s, 'p1', MAP)).toMatch(/No other player/);
		expect(attackTargets(s, 'p1', MAP, 'free').sort()).toEqual(['A', 'B', 'C', 'E', 'F', 'G']);
		expect(attack(s, 'p1', 'D', ctx(), 'free').error).toBeTruthy();
		s = ok(attack(s, 'p1', 'F', ctx(), 'free'));
		expect(fame(s, 'p1')).toBe(20);
		expect(s.attack).toMatchObject({ via: 'free', cost: 0, defender: 'p3' });
		expect(attackProblem(war(), 'p1', MAP, 'free')).toMatch(/no countries and none are free/);
	});
});

describe('every kind of turn still ends properly', () => {
	it('an away player in a duel simply runs out of time', () => {
		let s = duel();
		s = tick(s, ctx(T0 + 60_000));
		expect(s.attack).toBeNull();
		expect(passTurn(s, currentPlayerId(s), ctx(T0 + 60_000)).error).toBeUndefined();
	});
});
