// Tests for shared/room.ts: joining, seats, the lobby, starting, voting, timers and reconnecting.
import { describe, expect, it } from 'vitest';
import { CATEGORIES, CONFIG, WILDCARDS, type Category } from '../shared/config';
import { currentPlayerId, getPlayer, passTurn, PLAYABLE_WILDCARDS, type Ctx, type MapData } from '../shared/engine';
import {
	act,
	finishCheck,
	nameWithVote,
	pauseForSearch,
	resumeAfterSearch,
	searchProblem,
	startCheck,
	viewFor,
	advance,
	awayTurnDeadline,
	connect,
	createRoom,
	disconnect,
	makeRoomCode,
	nextAlarm,
	parseRoomCode,
	playerOfUser,
	ROOM_CODE_ALPHABET,
	syncOnline,
	userOfPlayer,
	voteResult,
	type Intent,
	type RoomOutcome,
	type RoomState,
	type RoomUser,
} from '../shared/room';

const MAP: MapData = {
	codes: ['A', 'B', 'C', 'D', 'E'],
	neighbours: { A: ['B'], B: ['A', 'C'], C: ['B', 'D'], D: ['C', 'E'], E: ['D'] },
};
const T0 = 5_000_000;
const ANNA: RoomUser = { id: 'u-anna', name: 'Anna' };
const BEN: RoomUser = { id: 'u-ben', name: 'Ben' };
const CLEO: RoomUser = { id: 'u-cleo', name: 'Cleo' };
const DAN: RoomUser = { id: 'u-dan', name: 'Dan' };
const EVE: RoomUser = { id: 'u-eve', name: 'Eve' };
const FAY: RoomUser = { id: 'u-fay', name: 'Fay' };

/** A random number that draws this category (see the engine tests). */
const catR = (c: Category) => CONFIG.wildcardChance + CONFIG.categoryChance * CATEGORIES.indexOf(c) + 0.01;
function ctx(now = T0, category: Category = 'athletes'): Ctx {
	// 0.999 for the turn-order shuffle keeps seat order; draws give `category`.
	let calls = 0;
	return { map: MAP, now, rng: () => (calls++ === 0 ? catR(category) : 0.999) };
}
const startCtx = (now = T0): Ctx => ({ map: MAP, now, rng: () => 0.999 });

function ok(outcome: RoomOutcome): RoomState {
	if (outcome.error) throw new Error(outcome.error);
	return outcome.room;
}
const send = (room: RoomState, user: RoomUser, intent: Intent, c = ctx()) => act(room, user.id, intent, c);

/** A lobby with these players connected, Anna hosting. */
function lobby(...users: RoomUser[]): RoomState {
	let room = createRoom('KQ7XM', ANNA, T0);
	for (const u of [ANNA, ...users]) room = ok(connect(room, u));
	return room;
}
/** A started game with these players (seat order = turn order). */
function game(...users: RoomUser[]): RoomState {
	return ok(send(lobby(...users), ANNA, { t: 'start' }, startCtx()));
}
/** The user whose turn it is. */
const turnUser = (room: RoomState) => userOfPlayer(room, currentPlayerId(room.game!))!;
const user = (id: string) => [ANNA, BEN, CLEO, DAN, EVE, FAY].find((u) => u.id === id)!;

/** The current player draws, picks `country` and names `person`: the vote opens. */
/**
 * The current player draws, picks `country` and names `person`. Friends & Family
 * is typed in and voted on. Other categories: the player picks the person (Wikidata
 * ID made from the name) and the automatic check can't decide, so the table votes:
 * the same vote as Phase 4.
 */
function answer(room: RoomState, country: string, person: string, category: Category = 'athletes', now = T0): RoomState {
	const u = user(turnUser(room));
	let r = ok(send(room, u, { t: 'draw' }, ctx(now, category)));
	r = ok(send(r, u, { t: 'pick', country }, ctx(now)));
	if (category === 'friends-family') return ok(send(r, u, { t: 'name', person }, ctx(now)));
	r = ok(startCheck(r, u.id, { id: idFor(person), label: person }, 'tok', ctx(now)));
	return finishCheck(r, 'tok', { decided: false, reason: 'test: no data' }, ctx(now));
}
const idFor = (person: string) => `Q${[...person.toLowerCase()].reduce((h, c) => h * 31 + c.charCodeAt(0), 7) % 1e9}`;

// ---------- Codes ----------

describe('room codes', () => {
	it('are 5 characters from an alphabet without look-alikes', () => {
		const code = makeRoomCode(Math.random);
		expect(code).toHaveLength(5);
		expect([...code].every((c) => ROOM_CODE_ALPHABET.includes(c))).toBe(true);
		expect(ROOM_CODE_ALPHABET).not.toMatch(/[01IOL]/);
	});

	it('are read forgivingly from what people type', () => {
		expect(parseRoomCode(' kq7xm ')).toBe('KQ7XM');
		expect(parseRoomCode('KQ7-XM')).toBe('KQ7XM');
		expect(parseRoomCode('KQ7X')).toBeNull();
		expect(parseRoomCode('KQ0XM')).toBeNull(); // 0 is never used
	});
});

// ---------- Joining and seats ----------

describe('joining and seats', () => {
	it('the creator is the host and has the first seat and colour', () => {
		const room = createRoom('KQ7XM', ANNA, T0);
		expect(room.hostId).toBe(ANNA.id);
		expect(room.seats).toEqual([{ userId: ANNA.id, name: 'Anna', colour: CONFIG.playerColours[0] }]);
		expect(room.phase).toBe('lobby');
	});

	it('newcomers take the next seat and the first free colour', () => {
		const room = lobby(BEN, CLEO);
		expect(room.seats.map((s) => [s.name, s.colour])).toEqual([
			['Anna', CONFIG.playerColours[0]],
			['Ben', CONFIG.playerColours[1]],
			['Cleo', CONFIG.playerColours[2]],
		]);
		expect(room.online.sort()).toEqual([ANNA.id, BEN.id, CLEO.id].sort());
	});

	it('has 5 seats at most; the sixth person watches', () => {
		const room = lobby(BEN, CLEO, DAN, EVE);
		expect(room.seats).toHaveLength(5);
		const full = connect(room, FAY);
		expect(full.error).toMatch(/full/);
		expect(full.room.seats).toHaveLength(5);
		expect(full.room.online).toContain(FAY.id); // connected, watching
	});

	it('nobody new gets a seat once the game has started', () => {
		const started = game(BEN);
		const late = connect(started, CLEO);
		expect(late.error).toMatch(/already started/);
		expect(late.room.seats).toHaveLength(2);
		expect(send(late.room, CLEO, { t: 'draw' }).error).toMatch(/watching/);
	});

	it('each player picks a free colour', () => {
		let room = lobby(BEN);
		room = ok(send(room, BEN, { t: 'colour', colour: CONFIG.playerColours[4] }));
		expect(room.seats[1].colour).toBe(CONFIG.playerColours[4]);
		expect(send(room, BEN, { t: 'colour', colour: CONFIG.playerColours[0] }).error).toMatch(/Someone else/);
		expect(send(room, BEN, { t: 'colour', colour: '#123456' }).error).toMatch(/isn’t a player colour/);
		// The colour Ben left is free again
		room = ok(send(room, ANNA, { t: 'colour', colour: CONFIG.playerColours[1] }));
		expect(room.seats[0].colour).toBe(CONFIG.playerColours[1]);
	});

	it('leaving the lobby frees the seat; if the host leaves, the next player hosts', () => {
		let room = lobby(BEN, CLEO);
		room = ok(send(room, ANNA, { t: 'leave' }));
		expect(room.seats.map((s) => s.name)).toEqual(['Ben', 'Cleo']);
		expect(room.hostId).toBe(BEN.id);
		room = ok(connect(room, DAN));
		expect(room.seats[2]).toMatchObject({ name: 'Dan', colour: CONFIG.playerColours[0] });
	});

	it('you can’t leave a game in progress (closing the tab is stepping away)', () => {
		expect(send(game(BEN), BEN, { t: 'leave' }).error).toMatch(/can’t leave/);
	});
});

// ---------- Reconnecting ----------

describe('reconnecting', () => {
	it('refreshing in the lobby puts you back in your seat with your colour', () => {
		let room = lobby(BEN, CLEO);
		room = ok(send(room, BEN, { t: 'colour', colour: CONFIG.playerColours[3] }));
		room = disconnect(room, BEN.id, T0 + 1000);
		expect(room.online).not.toContain(BEN.id);
		expect(room.away[BEN.id]).toBe(T0 + 1000);
		room = ok(connect(room, BEN));
		expect(room.seats).toHaveLength(3);
		expect(room.seats[1]).toMatchObject({ userId: BEN.id, colour: CONFIG.playerColours[3] });
		expect(room.online).toContain(BEN.id);
		expect(room.away[BEN.id]).toBeUndefined();
	});

	it('reconnecting during a game puts you back in your seat, and you can carry on', () => {
		let room = game(BEN);
		room = disconnect(room, ANNA.id, T0 + 1000);
		room = ok(connect(room, ANNA));
		expect(playerOfUser(room, ANNA.id)).toBe('p1');
		expect(send(room, ANNA, { t: 'draw' }).error).toBeUndefined();
	});

	it('another open tab keeps you online', () => {
		const room = disconnect(lobby(BEN), BEN.id, T0, true);
		expect(room.online).toContain(BEN.id);
	});

	it('after the room wakes up, open connections decide who is online', () => {
		let room = lobby(BEN, CLEO);
		room = syncOnline(room, [ANNA.id, ANNA.id, CLEO.id], T0 + 5000);
		expect(room.online.sort()).toEqual([ANNA.id, CLEO.id].sort());
		expect(room.away[BEN.id]).toBe(T0 + 5000);
	});

	it('a new display name shows in the lobby after reconnecting', () => {
		const room = ok(connect(lobby(BEN), { id: BEN.id, name: 'Benny' }));
		expect(room.seats[1].name).toBe('Benny');
	});
});

// ---------- Host settings and starting ----------

describe('room settings (section 10) and starting', () => {
	const settings = { mode: 'slow' as const, timeLimitMinutes: 30, answerSeconds: 45, friendsFamily: false, freePlacement: true, attackStyle: 'blitz' as const };

	it('only the host can change the settings', () => {
		const room = lobby(BEN);
		expect(send(room, BEN, { t: 'settings', settings }).error).toMatch(/Only the host/);
		expect(ok(send(room, ANNA, { t: 'settings', settings })).settings).toEqual(settings);
	});

	it('settings are checked like in the hot-seat game', () => {
		const room = lobby(BEN);
		expect(send(room, ANNA, { t: 'settings', settings: { ...settings, answerSeconds: 25 } }).error).toMatch(/answer timer/);
		expect(send(room, ANNA, { t: 'settings', settings: { ...settings, timeLimitMinutes: 0 } }).error).toMatch(/time limit/);
	});

	it('only the host can start, and only with 2 to 5 players', () => {
		expect(send(lobby(), ANNA, { t: 'start' }).error).toMatch(/2 to 5/);
		expect(send(lobby(BEN), BEN, { t: 'start' }).error).toMatch(/Only the host/);
		const started = game(BEN, CLEO);
		expect(started.phase).toBe('playing');
		expect(started.game!.players.map((p) => [p.name, p.colour])).toEqual(started.seats.map((s) => [s.name, s.colour]));
	});

	it('the game uses the room settings and the server clock', () => {
		let room = lobby(BEN);
		room = ok(send(room, ANNA, { t: 'settings', settings }));
		room = ok(send(room, ANNA, { t: 'start' }, startCtx(T0 + 7)));
		expect(room.game!.settings).toEqual(settings);
		expect(room.game!.endsAt).toBe(T0 + 7 + 30 * 60_000);
	});

	it('players with the same display name get told apart', () => {
		const twin = { id: 'u-anna-2', name: 'Anna' };
		const room = ok(send(lobby(twin), ANNA, { t: 'start' }, startCtx()));
		expect(room.game!.players.map((p) => p.name)).toEqual(['Anna', 'Anna (2)']);
	});

	it('seats map to engine players in seat order', () => {
		const room = game(BEN, CLEO);
		expect([ANNA, BEN, CLEO].map((u) => playerOfUser(room, u.id))).toEqual(['p1', 'p2', 'p3']);
		expect(userOfPlayer(room, 'p2')).toBe(BEN.id);
	});
});

// ---------- Playing: the server checks every intent ----------

describe('playing', () => {
	it('only the player whose turn it is can act', () => {
		const room = game(BEN);
		const other = turnUser(room) === ANNA.id ? BEN : ANNA;
		expect(send(room, other, { t: 'draw' }).error).toMatch(/isn’t your turn/);
	});

	it('the draw happens on the server (the deck never reaches the clients)', () => {
		const room = ok(send(game(BEN), ANNA, { t: 'draw' }, ctx(T0, 'celebrities')));
		expect(room.game!.step).toEqual({ name: 'pick', category: 'celebrities' });
	});

	it('naming opens a vote for the other players, with its own timer', () => {
		const room = answer(game(BEN, CLEO), 'A', 'Someone');
		expect(room.game!.step.name).toBe('check');
		expect(room.vote).toEqual({
			voters: [BEN.id, CLEO.id],
			votes: {},
			deadline: T0 + CONFIG.voteSeconds * 1000,
			unanimous: false,
			reason: 'Couldn’t check automatically: test: no data.',
		});
	});

	it('a used name is refused before any vote (2.4)', () => {
		let room = answer(game(BEN), 'A', 'Lionel Messi');
		room = ok(send(room, BEN, { t: 'vote', accept: true }));
		let r = ok(send(room, BEN, { t: 'draw' }));
		r = ok(send(r, BEN, { t: 'pick', country: 'E' }));
		const tried = startCheck(r, BEN.id, { id: idFor('Lionel Messi'), label: 'Lionel Messi' }, 'tok2', ctx());
		expect(tried.error).toMatch(/already been named/);
		expect(tried.room.vote).toBeNull();
		expect(tried.room.check).toBeNull();
		expect(tried.room.game!.step.name).toBe('name');
	});

	it('the game ends when the time runs out, and the host can take everyone back to the lobby', () => {
		let room = game(BEN);
		room = advance(room, ctx(room.game!.endsAt + 1));
		room = ok(send(room, ANNA, { t: 'draw' }, { map: MAP, now: room.game!.endsAt + 2, rng: () => 0.05 })); // a wildcard ends the last turn
		expect(room.phase).toBe('over');
		expect(room.game!.result).not.toBeNull();
		expect(send(room, BEN, { t: 'lobby' }).error).toMatch(/Only the host/);
		room = ok(send(room, ANNA, { t: 'lobby' }));
		expect(room.phase).toBe('lobby');
		expect(room.game).toBeNull();
		expect(room.seats).toHaveLength(2);
	});
});

// ---------- Voting ----------

describe('voting on answers', () => {
	it('2 players: the opponent decides', () => {
		const room = answer(game(BEN), 'A', 'Someone');
		const yes = ok(send(room, BEN, { t: 'vote', accept: true }));
		expect(yes.game!.owners.A).toBe('p1');
		expect(yes.vote).toBeNull();
		expect(yes.lastResult).toMatchObject({ accepted: true, person: 'Someone', country: 'A', vote: { yes: 1, no: 0 } });
		const no = ok(send(room, BEN, { t: 'vote', accept: false }));
		expect(no.game!.owners.A).toBeUndefined();
		expect(no.lastResult).toMatchObject({ accepted: false, vote: { yes: 0, no: 1 } });
	});

	it('passes only with more than half of the other players (3 players: both must agree)', () => {
		let room = answer(game(BEN, CLEO), 'A', 'Someone');
		room = ok(send(room, BEN, { t: 'vote', accept: true }));
		expect(room.vote).not.toBeNull(); // 1 of 2 isn't more than half
		const split = ok(send(room, CLEO, { t: 'vote', accept: false }));
		expect(split.game!.owners.A).toBeUndefined();
		const both = ok(send(room, CLEO, { t: 'vote', accept: true }));
		expect(both.game!.owners.A).toBe('p1');
	});

	it('4 players: 2 of the 3 others is enough, and the vote ends as soon as it’s decided', () => {
		let room = answer(game(BEN, CLEO, DAN), 'A', 'Someone');
		room = ok(send(room, BEN, { t: 'vote', accept: true }));
		room = ok(send(room, CLEO, { t: 'vote', accept: true }));
		expect(room.vote).toBeNull();
		expect(room.game!.owners.A).toBe('p1');

		let r = answer(game(BEN, CLEO, DAN), 'A', 'Someone');
		r = ok(send(r, BEN, { t: 'vote', accept: false }));
		r = ok(send(r, CLEO, { t: 'vote', accept: false }));
		expect(r.vote).toBeNull(); // 1 yes can't beat half any more
		expect(r.game!.owners.A).toBeUndefined();
	});

	it('a missing vote counts as yes when the vote timer runs out', () => {
		let room = answer(game(BEN, CLEO), 'A', 'Someone');
		room = ok(send(room, BEN, { t: 'vote', accept: true }));
		room = advance(room, ctx(T0 + CONFIG.voteSeconds * 1000 - 1));
		expect(room.vote).not.toBeNull();
		room = advance(room, ctx(T0 + CONFIG.voteSeconds * 1000));
		expect(room.game!.owners.A).toBe('p1');
		expect(room.lastResult).toMatchObject({ accepted: true, vote: { yes: 1, no: 0, missing: 1 } });
	});

	it('nobody voting at all means the answer passes', () => {
		const room = advance(answer(game(BEN, CLEO, DAN), 'A', 'Someone'), ctx(T0 + 60_000));
		expect(room.game!.owners.A).toBe('p1');
	});

	it('Friends & Family must be unanimous (3.4): one no rejects it straight away', () => {
		let room = answer(game(BEN, CLEO, DAN), 'A', 'My Aunt', 'friends-family');
		expect(room.vote!.unanimous).toBe(true);
		room = ok(send(room, BEN, { t: 'vote', accept: true }));
		room = ok(send(room, CLEO, { t: 'vote', accept: true }));
		expect(room.vote).not.toBeNull(); // still waiting for Dan
		const rejected = ok(send(room, DAN, { t: 'vote', accept: false }));
		expect(rejected.game!.owners.A).toBeUndefined();
		const early = ok(send(answer(game(BEN, CLEO, DAN), 'A', 'My Aunt', 'friends-family'), BEN, { t: 'vote', accept: false }));
		expect(early.vote).toBeNull();
		expect(early.game!.owners.A).toBeUndefined();
	});

	it('Friends & Family: all yes (missing votes count as yes) claims the country', () => {
		let room = answer(game(BEN, CLEO), 'A', 'My Aunt', 'friends-family');
		room = ok(send(room, BEN, { t: 'vote', accept: true }));
		room = advance(room, ctx(T0 + CONFIG.voteSeconds * 1000));
		expect(room.game!.owners.A).toBe('p1');
	});

	it('you can’t vote on your own answer, vote twice, or vote when there’s nothing to vote on', () => {
		let room = answer(game(BEN, CLEO), 'A', 'Someone');
		expect(send(room, ANNA, { t: 'vote', accept: true }).error).toMatch(/own answer/);
		room = ok(send(room, BEN, { t: 'vote', accept: true }));
		expect(send(room, BEN, { t: 'vote', accept: false }).error).toMatch(/already voted/);
		expect(send(game(BEN), BEN, { t: 'vote', accept: true }).error).toMatch(/nothing to vote/);
	});

	it('voteResult in numbers', () => {
		const v = (n: number, votes: Record<string, boolean>, unanimous = false) => ({
			voters: Array.from({ length: n }, (_, i) => `v${i}`),
			votes,
			deadline: 0,
			unanimous,
			reason: '',
		});
		expect(voteResult(v(1, { v0: true }), false)?.accepted).toBe(true);
		expect(voteResult(v(1, {}), false)).toBeNull();
		expect(voteResult(v(4, { v0: true, v1: true }), false)).toBeNull(); // 2 of 4 isn't more than half
		expect(voteResult(v(4, { v0: true, v1: true, v2: true }), false)?.accepted).toBe(true);
		expect(voteResult(v(4, { v0: false, v1: false }), false)?.accepted).toBe(false);
		expect(voteResult(v(4, { v0: true, v1: false }), true)).toEqual({ accepted: true, yes: 1, no: 1, missing: 2 });
		expect(voteResult(v(3, { v0: true, v1: true }, true), false)).toBeNull();
		expect(voteResult(v(3, { v0: true, v1: true }, true), true)?.accepted).toBe(true);
	});
});

// ---------- Timers and away players ----------

describe('timers (Durable Object alarms) and away players', () => {
	it('the next alarm is the earliest of: game clock, answer timer, check timer, vote timer, away turn', () => {
		let room = game(BEN);
		expect(nextAlarm(room)).toBe(room.game!.endsAt);
		room = ok(send(room, ANNA, { t: 'draw' }, ctx(T0)));
		room = ok(send(room, ANNA, { t: 'pick', country: 'A' }, ctx(T0 + 1000)));
		expect(nextAlarm(room)).toBe(T0 + 1000 + 30_000); // answer timer
		room = ok(startCheck(room, ANNA.id, { id: 'Q1', label: 'X' }, 'tok', ctx(T0 + 2000)));
		expect(nextAlarm(room)).toBe(T0 + 2000 + CONFIG.checkSeconds * 1000); // check timer
		room = finishCheck(room, 'tok', { decided: false, reason: 'no data' }, ctx(T0 + 3000));
		expect(nextAlarm(room)).toBe(T0 + 3000 + CONFIG.voteSeconds * 1000); // vote timer
		expect(nextAlarm(lobby(BEN))).toBeNull();
	});

	it('the answer timer runs out on the server like in the hot-seat game', () => {
		let room = game(BEN);
		room = ok(send(room, ANNA, { t: 'draw' }));
		room = ok(send(room, ANNA, { t: 'pick', country: 'A' }));
		room = advance(room, ctx(T0 + 30_000));
		expect(room.game!.step.name).toBe('backup'); // the short Back-Up pause
		room = advance(room, ctx(T0 + 30_000 + CONFIG.backUpSeconds * 1000));
		expect(turnUser(room)).toBe(BEN.id);
		expect(room.game!.lastFailed).toEqual({ country: 'A', player: 'p1' });
	});

	it('a player disconnected on their turn loses it when the answer time has passed', () => {
		let room = game(BEN);
		room = disconnect(room, ANNA.id, T0 + 5000);
		expect(awayTurnDeadline(room)).toBe(T0 + 5000 + 30_000);
		expect(nextAlarm(room)).toBe(T0 + 35_000);
		room = advance(room, ctx(T0 + 34_999));
		expect(turnUser(room)).toBe(ANNA.id);
		room = advance(room, ctx(T0 + 35_000));
		expect(turnUser(room)).toBe(BEN.id);
		expect(room.game!.log).toContainEqual(expect.objectContaining({ type: 'passed', player: 'p1' }));
		expect(getPlayer(room.game!, 'p1').turnsTaken).toBe(1);
	});

	it('coming back in time keeps the turn', () => {
		let room = game(BEN);
		room = disconnect(room, ANNA.id, T0 + 5000);
		room = ok(connect(room, ANNA));
		expect(awayTurnDeadline(room)).toBeNull();
		room = advance(room, ctx(T0 + 60_000));
		expect(turnUser(room)).toBe(ANNA.id);
	});

	it('a player already away when their turn comes gets the answer time from the start of the turn', () => {
		let room = game(BEN);
		room = disconnect(room, BEN.id, T0 + 1000);
		room = answer(room, 'A', 'Someone', 'athletes', T0 + 2000);
		// Ben is away, so his vote is missing: it counts as yes when the vote timer runs out
		room = advance(room, ctx(T0 + 2000 + CONFIG.voteSeconds * 1000));
		expect(room.game!.owners.A).toBe('p1');
		const turnStart = T0 + 2000 + CONFIG.voteSeconds * 1000;
		expect(turnUser(room)).toBe(BEN.id);
		expect(awayTurnDeadline(room)).toBe(turnStart + 30_000);
		room = advance(room, ctx(turnStart + 30_000));
		expect(turnUser(room)).toBe(ANNA.id);
	});

	it('engine: passTurn ends the turn without a claim and counts it', () => {
		const room = game(BEN);
		const passed = passTurn(room.game!, 'p1', ctx());
		expect(passed.error).toBeUndefined();
		expect(currentPlayerId(passed.state)).toBe('p2');
		expect(passTurn(room.game!, 'p2', ctx()).error?.code).toBe('not-your-turn');
		const checking = answer(room, 'A', 'X').game!;
		expect(passTurn(checking, 'p1', ctx()).error?.code).toBe('wrong-step');
	});

	it('the stored game log is trimmed so the room stays small', () => {
		let room = game(BEN);
		for (let i = 0; i < 80; i++) {
			const u = user(turnUser(room));
			room = ok(send(room, u, { t: 'draw' }, { map: MAP, now: T0 + i, rng: () => 0.05 })); // wildcard: turn ends
		}
		expect(room.game!.log.length).toBeLessThanOrEqual(60);
		expect(getPlayer(room.game!, 'p1').hand).toHaveLength(40);
	});
});

// ---------- The automatic name check (Phase 5) ----------

describe('the automatic name check', () => {
	function picking(): RoomState {
		let room = game(BEN, CLEO);
		room = ok(send(room, ANNA, { t: 'draw' }, ctx(T0, 'athletes')));
		return ok(send(room, ANNA, { t: 'pick', country: 'A' }, ctx(T0)));
	}
	const messi = { id: 'Q615', label: 'Lionel Messi', image: 'https://upload.wikimedia.org/messi.jpg' };

	it('picking a person starts the check (no vote), with its own timer', () => {
		const room = ok(startCheck(picking(), ANNA.id, messi, 'tok', ctx(T0 + 1000)));
		expect(room.game!.step).toMatchObject({ name: 'check', person: 'Lionel Messi', personId: 'Q615' });
		expect(room.check).toEqual({ token: 'tok', personId: 'Q615', label: 'Lionel Messi', image: messi.image, deadline: T0 + 1000 + CONFIG.checkSeconds * 1000 });
		expect(room.vote).toBeNull();
	});

	it('a ✅ claims the country and everyone sees the reason', () => {
		let room = ok(startCheck(picking(), ANNA.id, messi, 'tok', ctx()));
		room = finishCheck(room, 'tok', { decided: true, accepted: true, reason: 'Lionel Messi: Argentina, association football player' }, ctx());
		expect(room.game!.owners.A).toBe('p1');
		expect(room.check).toBeNull();
		expect(room.lastResult).toEqual({
			person: 'Lionel Messi',
			country: 'A',
			category: 'athletes',
			accepted: true,
			reason: 'Lionel Messi: Argentina, association football player',
			image: messi.image,
		});
		expect(getPlayer(room.game!, 'p1').names).toEqual(['Lionel Messi']);
	});

	it('a ❌ leaves the country free, with the reason', () => {
		let room = ok(startCheck(picking(), ANNA.id, messi, 'tok', ctx()));
		room = finishCheck(room, 'tok', { decided: true, accepted: false, reason: 'Not from Brazil (citizenship: Argentina)' }, ctx());
		expect(room.game!.owners.A).toBeUndefined();
		expect(room.lastResult).toMatchObject({ accepted: false, reason: 'Not from Brazil (citizenship: Argentina)' });
	});

	it('if the check can’t decide, the other players vote, and are told why', () => {
		let room = ok(startCheck(picking(), ANNA.id, messi, 'tok', ctx()));
		room = finishCheck(room, 'tok', { decided: false, reason: 'Wikidata doesn’t say which country Lionel Messi is from' }, ctx());
		expect(room.check).toBeNull();
		expect(room.vote).toMatchObject({ voters: [BEN.id, CLEO.id], unanimous: false });
		expect(room.vote!.reason).toMatch(/^Couldn’t check automatically: Wikidata doesn’t say/);
	});

	it('if Wikidata is too slow, the table votes when the check timer runs out', () => {
		let room = ok(startCheck(picking(), ANNA.id, messi, 'tok', ctx(T0)));
		room = advance(room, ctx(T0 + CONFIG.checkSeconds * 1000 - 1));
		expect(room.check).not.toBeNull();
		room = advance(room, ctx(T0 + CONFIG.checkSeconds * 1000));
		expect(room.check).toBeNull();
		expect(room.vote!.reason).toMatch(/took too long/);
		// …and a late answer from Wikidata is ignored
		const late = finishCheck(room, 'tok', { decided: true, accepted: false, reason: 'late' }, ctx(T0 + 20_000));
		expect(late).toBe(room);
	});

	it('if Wikipedia can’t be searched, the typed name goes to a vote', () => {
		const room = ok(nameWithVote(picking(), ANNA.id, 'messi', 'Couldn’t search Wikipedia right now.', ctx()));
		expect(room.game!.step).toMatchObject({ name: 'check', person: 'messi' });
		expect(room.vote!.reason).toBe('Couldn’t search Wikipedia right now.');
	});

	it('only the player whose turn it is can search and pick, and only while naming', () => {
		expect(startCheck(picking(), BEN.id, messi, 'tok', ctx()).error).toMatch(/isn’t your turn/);
		expect(searchProblem(game(BEN), ANNA.id)).toMatch(/can’t name someone now/);
		expect(searchProblem(picking(), ANNA.id)).toBeNull();
	});

	it('Friends & Family is typed in and voted on, unanimously; other categories can’t skip the check', () => {
		expect(send(picking(), ANNA, { t: 'name', person: 'Lionel Messi' }).error).toMatch(/Search for the person/);
		let room = game(BEN, CLEO);
		room = ok(send(room, ANNA, { t: 'draw' }, ctx(T0, 'friends-family')));
		room = ok(send(room, ANNA, { t: 'pick', country: 'A' }));
		expect(searchProblem(room, ANNA.id)).toMatch(/Friends & Family/);
		room = ok(send(room, ANNA, { t: 'name', person: 'My Aunt Joan' }));
		expect(room.vote).toMatchObject({ unanimous: true, reason: expect.stringContaining('Friends & Family') });
	});
});

describe('2.4 once per game, by Wikidata ID: "Messi" and "Lionel Messi" are the same person', () => {
	it('a person picked from a different search is still the same person', () => {
		let room = game(BEN);
		room = ok(send(room, ANNA, { t: 'draw' }, ctx(T0, 'athletes')));
		room = ok(send(room, ANNA, { t: 'pick', country: 'A' }));
		// Anna searched "Messi" and picked Q615
		room = ok(startCheck(room, ANNA.id, { id: 'Q615', label: 'Lionel Messi' }, 't1', ctx()));
		room = finishCheck(room, 't1', { decided: true, accepted: true, reason: 'ok' }, ctx());
		// Ben searches "Lionel Andrés Messi" and gets Q615 again
		room = ok(send(room, BEN, { t: 'draw' }, ctx(T0, 'athletes')));
		room = ok(send(room, BEN, { t: 'pick', country: 'E' }));
		const again = startCheck(room, BEN.id, { id: 'Q615', label: 'Lionel Andrés Messi' }, 't2', ctx());
		expect(again.error).toMatch(/Lionel Messi has already been named by Anna/);
		// A different person with a similar name is fine
		expect(startCheck(room, BEN.id, { id: 'Q41500870', label: 'Jorge Messi' }, 't3', ctx()).error).toBeUndefined();
	});
});

// ---------- Secret hands (2.6) ----------

describe('2.6 wildcard hands are secret', () => {
	function withWildcards(): RoomState {
		let room = game(BEN, CLEO);
		room = ok(send(room, ANNA, { t: 'draw' }, { map: MAP, now: T0, rng: rngFor('passport') }));
		room = ok(send(room, BEN, { t: 'draw' }, { map: MAP, now: T0, rng: rngFor('spy') }));
		return room;
	}
	const rngFor = (w: string) => {
		const values = [0.05, (WILDCARDS.indexOf(w as (typeof WILDCARDS)[number]) + 0.5) / WILDCARDS.length];
		let i = 0;
		return () => values[Math.min(i++, values.length - 1)];
	};

	it('each player sees their own wildcards, and only how many the others hold', () => {
		const room = withWildcards();
		const anna = viewFor(room, ANNA.id).game!;
		expect(anna.players[0]).toMatchObject({ name: 'Anna', hand: ['passport'], handSize: 1 });
		expect(anna.players[1]).toMatchObject({ name: 'Ben', hand: null, handSize: 1 });
		const ben = viewFor(room, BEN.id).game!;
		expect(ben.players[0]).toMatchObject({ hand: null, handSize: 1 });
		expect(ben.players[1]).toMatchObject({ hand: ['spy'], handSize: 1 });
	});

	it('nobody can read which wildcard someone drew from the game log', () => {
		const room = withWildcards();
		const seenByCleo = JSON.stringify(viewFor(room, CLEO.id));
		expect(seenByCleo).not.toContain('passport');
		expect(seenByCleo).not.toContain('spy');
		const annaDraw = viewFor(room, BEN.id).game!.log.find((e) => e.type === 'drew' && e.player === 'p1');
		expect(annaDraw).toMatchObject({ card: { kind: 'wildcard', wildcard: null } });
		// Anna sees her own draw
		expect(JSON.stringify(viewFor(room, ANNA.id))).toContain('passport');
	});

	it('someone watching sees no hands at all', () => {
		const seen = viewFor(withWildcards(), 'u-watcher').game!;
		expect(seen.players.every((p) => p.hand === null)).toBe(true);
		expect(seen.players.map((p) => p.handSize)).toEqual([1, 1, 0]);
	});

	it('the check’s internal token isn’t sent to players', () => {
		let room = game(BEN);
		room = ok(send(room, ANNA, { t: 'draw' }, ctx(T0, 'athletes')));
		room = ok(send(room, ANNA, { t: 'pick', country: 'A' }));
		room = ok(startCheck(room, ANNA.id, { id: 'Q615', label: 'Lionel Messi' }, 'secret-token', ctx()));
		expect(JSON.stringify(viewFor(room, BEN.id))).not.toContain('secret-token');
	});
});

// ---------- Wildcards in a room (Phase 6a) ----------

describe('wildcards in a room', () => {
	const giveCard = (room: RoomState, playerId: string, card: (typeof WILDCARDS)[number]): RoomState => ({
		...room,
		game: { ...room.game!, players: room.game!.players.map((p) => (p.id === playerId ? { ...p, hand: [...p.hand, card] } : p)) },
	});

	it('a player plays a card through the room; the server checks it', () => {
		let room = giveCard(game(BEN), 'p1', 'knowitall');
		expect(send(room, BEN, { t: 'play', wildcard: 'knowitall' }).error).toMatch(/don’t have/);
		room = ok(send(room, ANNA, { t: 'play', wildcard: 'knowitall' }));
		expect(room.game!.step).toEqual({ name: 'choose' });
		room = ok(send(room, ANNA, { t: 'category', category: 'celebrities' }));
		expect(room.game!.step).toEqual({ name: 'pick', category: 'celebrities' });
	});

	it('a Back-Up try is searched, checked and voted on like any answer, by the Back-Up player', () => {
		let room = giveCard(game(BEN, CLEO), 'p3', 'back-up');
		room = answer(room, 'A', 'Anna Wrong'); // check can't decide → vote
		room = ok(send(room, BEN, { t: 'vote', accept: false })); // 1 of 2 can't be more than half: rejected
		expect(room.game!.step).toMatchObject({ name: 'backup', country: 'A', failedBy: 'p1' });
		expect(nextAlarm(room)).toBe((room.game!.step as { deadline: number }).deadline);
		room = ok(send(room, CLEO, { t: 'play', wildcard: 'back-up' }));
		expect(searchProblem(room, CLEO.id)).toBeNull();
		expect(searchProblem(room, ANNA.id)).toMatch(/isn’t your turn/);
		room = ok(startCheck(room, CLEO.id, { id: 'Q99', label: 'Cleo Pick' }, 'tb', ctx()));
		room = finishCheck(room, 'tb', { decided: false, reason: 'no data' }, ctx());
		expect(room.vote!.voters.sort()).toEqual([ANNA.id, BEN.id].sort()); // everyone but Cleo
		room = ok(send(room, ANNA, { t: 'vote', accept: true }));
		room = ok(send(room, BEN, { t: 'vote', accept: true }));
		expect(room.game!.owners.A).toBe('p3');
	});

	it('the answer timer pauses during a search and the alarm waits for it', () => {
		let room = game(BEN);
		room = ok(send(room, ANNA, { t: 'draw' }, ctx(T0, 'athletes')));
		room = ok(send(room, ANNA, { t: 'pick', country: 'A' }, ctx(T0)));
		room = ok(pauseForSearch(room, ANNA.id, ctx(T0 + 5000)));
		expect(nextAlarm(room)).toBe(T0 + 5000 + CONFIG.searchPauseMaxSeconds * 1000);
		room = advance(room, ctx(T0 + 31_000)); // a slow search, past the old deadline: still naming
		expect(room.game!.step.name).toBe('name');
		room = resumeAfterSearch(room, ctx(T0 + 32_000));
		expect(room.game!.step).toMatchObject({ name: 'name', deadline: T0 + 32_000 + 25_000 }); // the 25 s that were left
		expect(pauseForSearch(room, BEN.id, ctx()).error).toMatch(/isn’t your turn/);
	});
});

describe('Phase 6b wildcards and test mode in a room', () => {
	const giveCard = (room: RoomState, playerId: string, card: (typeof WILDCARDS)[number]): RoomState => ({
		...room,
		game: { ...room.game!, players: room.game!.players.map((p) => (p.id === playerId ? { ...p, hand: [...p.hand, card] } : p)) },
	});

	it('test mode is a host setting; every player starts with one of each playable wildcard', () => {
		let room = lobby(BEN);
		const settings = { mode: 'slow' as const, timeLimitMinutes: 30, answerSeconds: 30, friendsFamily: true, freePlacement: false, testMode: true };
		expect(send(room, BEN, { t: 'settings', settings }).error).toMatch(/Only the host/);
		room = ok(send(room, ANNA, { t: 'settings', settings }));
		expect(room.settings.testMode).toBe(true);
		room = ok(send(room, ANNA, { t: 'start' }, startCtx()));
		expect(getPlayer(room.game!, 'p2').hand.length).toBe(PLAYABLE_WILDCARDS.length);
		// Still secret: Anna sees only her own
		expect(viewFor(room, ANNA.id).game!.players[1].hand).toBeNull();
		// Switching it off drops it
		const off = ok(send(lobby(BEN), ANNA, { t: 'settings', settings: { ...settings, testMode: false } }));
		expect(off.settings.testMode).toBeUndefined();
	});

	it('play sends the card’s choices (Fortress: which country)', () => {
		let room = giveCard(game(BEN), 'p1', 'fortress');
		room = { ...room, game: { ...room.game!, owners: { A: 'p1' } } };
		expect(send(room, ANNA, { t: 'play', wildcard: 'fortress', country: 'E' }).error).toMatch(/highlighted/);
		room = ok(send(room, ANNA, { t: 'play', wildcard: 'fortress', country: 'A' }));
		expect(room.game!.fortresses.A).toEqual({ owner: 'p1', roundsLeft: CONFIG.fortressRounds });
	});

	it('Spy: the cards go only to the spy, who arranges them', () => {
		let room = giveCard(game(BEN), 'p1', 'spy');
		room = ok(send(room, ANNA, { t: 'play', wildcard: 'spy' }));
		expect(viewFor(room, BEN.id).game!.step).toEqual({ name: 'spy', cards: [] });
		const cards = (viewFor(room, ANNA.id).game!.step as { cards: unknown[] }).cards;
		expect(cards).toHaveLength(CONFIG.spyCards);
		expect(send(room, BEN, { t: 'arrange', order: [0, 1, 2] }).error).toMatch(/isn’t your turn/);
		room = ok(send(room, ANNA, { t: 'arrange', order: [2, 1, 0] }));
		expect(room.game!.step).toEqual({ name: 'draw' });
		expect(room.game!.upcoming).toEqual([...cards].reverse());
	});

	it('Revolution: the Shield pause is on the alarm; the owner may play Shield', () => {
		let room = giveCard(giveCard(game(BEN), 'p1', 'revolution'), 'p2', 'shield');
		room = {
			...room,
			game: { ...room.game!, owners: { A: 'p1', E: 'p2' }, players: room.game!.players.map((p) => ({ ...p, turnsTaken: CONFIG.peaceTurnsPerPlayer })) },
		};
		room = ok(send(room, ANNA, { t: 'play', wildcard: 'revolution', country: 'E' }));
		expect(nextAlarm(room)).toBe(T0 + CONFIG.shieldSeconds * 1000);
		room = ok(send(room, BEN, { t: 'play', wildcard: 'shield' }, ctx(T0 + 1000)));
		expect(room.game!.owners.E).toBe('p2');
		expect(turnUser(room)).toBe(BEN.id);
	});

	it('Revolution: the owner searches and is checked, any category, with the timer paused while searching', () => {
		let room = giveCard(game(BEN), 'p1', 'revolution');
		room = {
			...room,
			game: { ...room.game!, owners: { A: 'p1', E: 'p2' }, players: room.game!.players.map((p) => ({ ...p, turnsTaken: CONFIG.peaceTurnsPerPlayer })) },
		};
		room = ok(send(room, ANNA, { t: 'play', wildcard: 'revolution', country: 'E' }));
		room = advance(room, ctx(T0 + 6000));
		expect(room.game!.step).toMatchObject({ name: 'name', actor: 'p2', category: 'any', purpose: 'defend' });
		expect(searchProblem(room, ANNA.id)).toMatch(/isn’t your turn/);
		room = ok(pauseForSearch(room, BEN.id, ctx(T0 + 7000)));
		expect(room.game!.step).toMatchObject({ paused: { remainingMs: 14_000 } });
		room = resumeAfterSearch(room, ctx(T0 + 9000));
		room = ok(startCheck(room, BEN.id, { id: 'Q5', label: 'Ben Local' }, 'rv', ctx(T0 + 9000)));
		room = finishCheck(room, 'rv', { decided: true, accepted: true, reason: 'ok' }, ctx(T0 + 10_000));
		expect(room.game!.owners.E).toBe('p2');
		expect(room.lastResult).toMatchObject({ category: 'any', accepted: true });
	});

	it('Open Season online: everyone searches at once, the first accepted answer wins', () => {
		let room = giveCard(game(BEN, CLEO), 'p1', 'open-season');
		room = ok(send(room, ANNA, { t: 'play', wildcard: 'open-season' }, { map: MAP, now: T0, rng: () => 0 }));
		expect(room.game!.step).toEqual({ name: 'race', country: 'A', deadline: T0 + 30_000 });
		expect(nextAlarm(room)).toBe(T0 + 30_000);
		// Everyone may search, and the race timer doesn't stop for it
		for (const u of [ANNA, BEN, CLEO]) expect(searchProblem(room, u.id, T0)).toBeNull();
		room = ok(pauseForSearch(room, BEN.id, ctx(T0 + 1000)));
		expect(room.game!.step).toEqual({ name: 'race', country: 'A', deadline: T0 + 30_000 });
		// Ben and Cleo both pick someone
		room = ok(startCheck(room, BEN.id, { id: 'Q1', label: 'Ben Pick' }, 'rb', ctx(T0 + 2000)));
		room = ok(startCheck(room, CLEO.id, { id: 'Q2', label: 'Cleo Pick' }, 'rc', ctx(T0 + 2000)));
		expect(searchProblem(room, BEN.id, T0 + 2000)).toMatch(/being checked/);
		expect(viewFor(room, ANNA.id).racing).toEqual({ [BEN.id]: 'Ben Pick', [CLEO.id]: 'Cleo Pick' });
		expect(JSON.stringify(viewFor(room, ANNA.id))).not.toContain('"rb"'); // no tokens sent
		// Ben is rejected and may try again; Cleo is accepted and wins
		room = finishCheck(room, 'rb', { decided: true, accepted: false, reason: 'Not from A' }, ctx(T0 + 3000));
		expect(room.game!.step.name).toBe('race');
		expect(searchProblem(room, BEN.id, T0 + 3000)).toBeNull();
		room = finishCheck(room, 'rc', { decided: true, accepted: true, reason: 'Cleo Pick: A' }, ctx(T0 + 4000));
		expect(room.game!.owners.A).toBe('p3');
		expect(room.lastResult).toMatchObject({ person: 'Cleo Pick', accepted: true });
		expect(turnUser(room)).toBe(BEN.id);
		expect(room.races).toBeUndefined();
	});

	it('Open Season online: no vote in a race; a check that can’t decide is a miss', () => {
		let room = giveCard(game(BEN), 'p1', 'open-season');
		room = ok(send(room, ANNA, { t: 'play', wildcard: 'open-season' }, { map: MAP, now: T0, rng: () => 0 }));
		expect(nameWithVote(room, BEN.id, 'Typed', 'down', ctx(T0 + 1000)).error).toMatch(/Try again/);
		room = ok(startCheck(room, BEN.id, { id: 'Q1', label: 'Ben Pick' }, 'rb', ctx(T0 + 1000)));
		room = finishCheck(room, 'rb', { decided: false, reason: 'no data' }, ctx(T0 + 2000));
		expect(room.vote).toBeNull();
		expect(room.game!.step.name).toBe('race');
		room = advance(room, ctx(T0 + 30_000));
		expect(room.game!.owners.A).toBeUndefined();
		expect(turnUser(room)).toBe(BEN.id);
	});
});

describe('Phase 7a: Fame, the shop and offers in a room', () => {
	const withGame = (room: RoomState, change: (g: NonNullable<RoomState['game']>) => NonNullable<RoomState['game']>): RoomState => ({
		...room,
		game: change(room.game!),
	});
	const setFame = (room: RoomState, playerId: string, fame: number) =>
		withGame(room, (g) => ({ ...g, players: g.players.map((p) => (p.id === playerId ? { ...p, fame } : p)) }));

	it('buy: checked by the server and shown to everyone; a bought wildcard stays secret', () => {
		let room = setFame(game(BEN), 'p1', 6);
		expect(send(room, BEN, { t: 'buy', item: 'wildcard' }).error).toMatch(/your own turn/);
		room = ok(send(room, ANNA, { t: 'buy', item: 'wildcard' }));
		expect(getPlayer(room.game!, 'p1').fame).toBe(1);
		expect(getPlayer(room.game!, 'p1').hand).toHaveLength(1);
		expect(viewFor(room, BEN.id).game!.log.at(-1)).toMatchObject({ type: 'bought', item: 'wildcard', cost: 5 });
		expect(viewFor(room, BEN.id).game!.log.at(-1)).not.toHaveProperty('wildcard');
		expect(send(room, ANNA, { t: 'buy', item: 'wildcard' }).error).toMatch(/need 5 Fame/);
		expect(send(room, ANNA, { t: 'buy', item: 'nonsense' as never }).error).toBeTruthy();
	});

	it('Passage: the boxed-in player offers, the neighbour answers; the offer is on the alarm', () => {
		// Anna owns A, Ben owns B: Anna is boxed in.
		let room = setFame(withGame(game(BEN), (g) => ({ ...g, owners: { A: 'p1', B: 'p2' } })), 'p1', 5);
		room = ok(send(room, ANNA, { t: 'offer', kind: 'passage', to: 'p2', fame: 2 }));
		expect(room.game!.step).toMatchObject({ name: 'offer', to: 'p2' });
		expect(nextAlarm(room)).toBe(T0 + CONFIG.offerSeconds * 1000);
		expect(send(room, ANNA, { t: 'respond', accept: true }).error).toMatch(/isn’t for you/);
		room = ok(send(room, BEN, { t: 'respond', accept: true }, ctx(T0 + 1000)));
		expect(getPlayer(room.game!, 'p2').fame).toBe(2);
		expect(room.game!.passages).toEqual([{ player: 'p1', through: 'p2', turnsLeft: CONFIG.passageTurns }]);
	});

	it('an offer nobody answers is refused when the time runs out', () => {
		let room = setFame(withGame(game(BEN), (g) => ({ ...g, owners: { A: 'p1', B: 'p2' } })), 'p1', 5);
		room = ok(send(room, ANNA, { t: 'offer', kind: 'buyout', to: 'p2', fame: 3, country: 'B' }));
		room = advance(room, ctx(T0 + CONFIG.offerSeconds * 1000));
		expect(room.game!.step).toEqual({ name: 'draw' });
		expect(room.game!.owners.B).toBe('p2');
		expect(getPlayer(room.game!, 'p1').fame).toBe(5);
	});

	it('Embargo is played on a player', () => {
		let room = withGame(game(BEN), (g) => ({ ...g, players: g.players.map((p) => (p.id === 'p1' ? { ...p, hand: ['embargo'] } : p)) }));
		expect(send(room, ANNA, { t: 'play', wildcard: 'embargo' }).error).toMatch(/Choose a player/);
		room = ok(send(room, ANNA, { t: 'play', wildcard: 'embargo', player: 'p2' }));
		expect(getPlayer(room.game!, 'p2').embargoed).toBe(true);
	});
});

describe('Phase 7b: attacks in a room', () => {
	/** Anna owns A, Ben owns B (next to each other), peace is over, both have 20 Fame. */
	const atWar = (room: RoomState): RoomState => ({
		...room,
		game: {
			...room.game!,
			owners: { A: 'p1', B: 'p2' },
			players: room.game!.players.map((p) => ({ ...p, fame: 20, turnsTaken: CONFIG.peaceTurnsPerPlayer })),
		},
	});
	/** Anna attacks B; the Shield pause runs out; the duel starts with Anna's go. */
	function duelRoom(...users: RoomUser[]): RoomState {
		let room = atWar(game(BEN, ...users));
		room = ok(send(room, ANNA, { t: 'attack', country: 'B' }));
		expect(room.game!.step).toMatchObject({ name: 'shield', action: 'attack' });
		expect(nextAlarm(room)).toBe(T0 + CONFIG.shieldSeconds * 1000);
		room = advance(room, ctx(T0 + CONFIG.shieldSeconds * 1000));
		expect(room.game!.step).toMatchObject({ name: 'name', purpose: 'duel', actor: 'p1' });
		return room;
	}

	it('attack with Fame; the duel answers are searched and checked like any other', () => {
		let room = duelRoom();
		expect(searchProblem(room, BEN.id)).toMatch(/isn’t your turn/);
		expect(searchProblem(room, ANNA.id)).toBeNull();
		room = ok(startCheck(room, ANNA.id, { id: 'Q1', label: 'Usain Bolt' }, 't1', ctx(T0 + 7000)));
		room = finishCheck(room, 't1', { decided: true, accepted: true, reason: 'Usain Bolt: B, sprinter' }, ctx(T0 + 8000));
		expect(room.game!.step).toMatchObject({ actor: 'p2', purpose: 'duel' });
		expect(searchProblem(room, BEN.id)).toBeNull();
		room = ok(startCheck(room, BEN.id, { id: 'Q2', label: 'Not Sporty' }, 't2', ctx(T0 + 9000)));
		room = finishCheck(room, 't2', { decided: true, accepted: false, reason: 'not an athlete' }, ctx(T0 + 10_000));
		expect(room.game!.owners.B).toBe('p1');
	});

	it('a duel answer the check can’t decide: with no players outside the duel, it counts', () => {
		let room = duelRoom();
		room = ok(startCheck(room, ANNA.id, { id: 'Q1', label: 'Someone' }, 't1', ctx(T0 + 7000)));
		room = finishCheck(room, 't1', { decided: false, reason: 'no data' }, ctx(T0 + 8000));
		expect(room.vote).toBeNull();
		expect(room.game!.step).toMatchObject({ actor: 'p2', purpose: 'duel' });
		expect(room.lastResult).toMatchObject({ accepted: true, reason: expect.stringMatching(/outside the duel/) });
	});

	it('with a third player, only they vote on a duel answer', () => {
		let room = duelRoom(CLEO);
		room = ok(startCheck(room, ANNA.id, { id: 'Q1', label: 'Someone' }, 't1', ctx(T0 + 7000)));
		room = finishCheck(room, 't1', { decided: false, reason: 'no data' }, ctx(T0 + 8000));
		expect(room.vote?.voters).toEqual([CLEO.id]);
	});

	it('give up, end turn, buy a defence and Reinforcements go through intents', () => {
		let room = duelRoom();
		expect(send(room, ANNA, { t: 'buy', item: 'reinforcements' }).error).toMatch(/for your country/);
		room = ok(send(room, BEN, { t: 'buy', item: 'reinforcements' }));
		expect(room.game!.attack).toMatchObject({ skips: 1 });
		room = ok(send(room, ANNA, { t: 'giveup' }));
		expect(room.game!.owners.B).toBe('p2');
		expect(turnUser(room)).toBe(BEN.id);
		room = ok(send(room, BEN, { t: 'buy', item: 'wall', country: 'B' }));
		expect(room.game!.defences).toEqual({ B: 1 });
	});
});

describe('Phase 7c: alliances and Blitz in a room', () => {
	/** Anna A, Ben B, Cleo C (a line A — B — C), peace over, 20 Fame each, Anna's turn. */
	const atWar = (room: RoomState, extra: Partial<NonNullable<RoomState['game']>> = {}): RoomState => ({
		...room,
		game: {
			...room.game!,
			owners: { A: 'p1', B: 'p2', C: 'p3' },
			players: room.game!.players.map((p) => ({ ...p, fame: 20, turnsTaken: CONFIG.peaceTurnsPerPlayer, hand: ['alliance', 'betrayal'] })),
			...extra,
		},
	});
	const annaFirst = (room: RoomState): RoomState => ({ ...room, game: { ...room.game!, turnIndex: room.game!.turnOrder.indexOf('p1') } });

	it('the Attack style setting: Duel unless the host picks Blitz', () => {
		const room = lobby(BEN);
		const base = { mode: 'slow' as const, timeLimitMinutes: 30, answerSeconds: 30, friendsFamily: true, freePlacement: false };
		expect(ok(send(room, ANNA, { t: 'settings', settings: base })).settings.attackStyle).toBe('duel');
		expect(ok(send(room, ANNA, { t: 'settings', settings: { ...base, attackStyle: 'blitz' } })).settings.attackStyle).toBe('blitz');
		expect(ok(send(room, ANNA, { t: 'settings', settings: { ...base, attackStyle: 'nope' as never } })).settings.attackStyle).toBe('duel');
	});

	it('offer an alliance; only that player answers; the alarm ends the offer in time', () => {
		let room = annaFirst(atWar(game(BEN, CLEO)));
		room = ok(send(room, ANNA, { t: 'play', wildcard: 'alliance', player: 'p2' }));
		expect(nextAlarm(room)).toBe(T0 + CONFIG.allianceOfferSeconds * 1000);
		expect(send(room, CLEO, { t: 'ally', accept: true }).error).toMatch(/isn’t for you/);
		room = ok(send(room, BEN, { t: 'ally', accept: true }));
		expect(room.game!.alliances).toEqual([['p1', 'p2']]);
		room = ok(send(room, ANNA, { t: 'endalliance' }));
		expect(room.game!.alliances).toEqual([]);
	});

	it('tag in: the ally searches and answers; they don’t vote on their own answer', () => {
		// Ben and Cleo are allies; Anna attacks Ben's B.
		let room = annaFirst(atWar(game(BEN, CLEO, DAN), { owners: { A: 'p1', B: 'p2', C: 'p3' }, alliances: [['p2', 'p3']] }));
		room = ok(send(room, ANNA, { t: 'attack', country: 'B' }));
		room = advance(room, ctx(T0 + CONFIG.shieldSeconds * 1000));
		room = ok(startCheck(room, ANNA.id, { id: 'Q1', label: 'Usain Bolt' }, 't1', ctx(T0 + 7000)));
		room = finishCheck(room, 't1', { decided: true, accepted: true, reason: 'ok' }, ctx(T0 + 8000));
		expect(room.game!.step).toMatchObject({ actor: 'p2' });
		room = ok(send(room, CLEO, { t: 'tagin' }, ctx(T0 + 9000)));
		expect(searchProblem(room, BEN.id)).toMatch(/isn’t your turn/);
		expect(searchProblem(room, CLEO.id)).toBeNull();
		room = ok(startCheck(room, CLEO.id, { id: 'Q2', label: 'Someone' }, 't2', ctx(T0 + 10_000)));
		room = finishCheck(room, 't2', { decided: false, reason: 'no data' }, ctx(T0 + 11_000));
		expect(room.vote?.voters).toEqual([DAN.id]);
	});

	it('Blitz: the attacker answers 4 categories, switching category by intent', () => {
		let room = annaFirst(atWar(game(BEN), { settings: { ...room0Settings(), attackStyle: 'blitz' }, owners: { A: 'p1', B: 'p2' } }));
		room = ok(send(room, ANNA, { t: 'attack', country: 'B' }));
		room = advance(room, ctx(T0 + CONFIG.shieldSeconds * 1000));
		expect(room.game!.step).toMatchObject({ name: 'name', purpose: 'blitz', actor: 'p1', category: 'athletes' });
		room = ok(send(room, ANNA, { t: 'blitzcat', category: 'fictional' }, ctx(T0 + 7000)));
		expect(room.game!.step).toMatchObject({ category: 'fictional' });
		const people = ['Sherlock Holmes', 'Usain Bolt', 'Marie Curie', 'Beyoncé'];
		for (const [i, label] of people.entries()) {
			room = ok(startCheck(room, ANNA.id, { id: `Q${i}`, label }, `b${i}`, ctx(T0 + 8000 + i * 1000)));
			room = finishCheck(room, `b${i}`, { decided: true, accepted: true, reason: 'ok' }, ctx(T0 + 8500 + i * 1000));
		}
		expect(room.game!.owners.B).toBe('p1');
	});

	function room0Settings() {
		return { mode: 'slow' as const, timeLimitMinutes: 60, answerSeconds: 30, friendsFamily: true, freePlacement: false };
	}
});
