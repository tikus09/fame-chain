// Online room rules (Phase 4): seats, the lobby, voting on answers, who is
// online, and when the next timer is due. Pure functions like the engine: the
// RoomDurableObject (src/server/room-object.ts) calls them and stores the result.
// The game itself is shared/engine.ts, unchanged.
//
// Owner decisions for online play:
//   - Answers are checked automatically (Phase 5, rulebook 3.1): the player picks
//     the person from search results and the server checks them with Wikidata
//     (shared/wikidata.ts). Friends & Family is a unanimous vote (3.4).
//   - If the check can't decide (no data, Wikimedia down, too slow), the other
//     players vote instead: it passes if more than half vote yes; with 2 players
//     the opponent decides. Votes have a timer and a missing vote counts as yes.
//   - Wildcard hands are secret (2.6): each player is sent only their own hand.
//   - A player who is disconnected on their turn loses the turn once the answer
//     timer's worth of time has passed.
import { CONFIG, type Category, type WildcardId } from './config';
import {
	createGame,
	actingPlayerId,
	arrangeSpy,
	raceProblem,
	resolveRace,
	chooseCategory,
	currentPlayerId,
	pauseAnswer,
	playWildcard,
	buy,
	attack,
	chooseScoutCategory,
	endTurnAfterAttack,
	giveUp,
	makeOffer,
	respondOffer,
	respondAlliance,
	endAlliance,
	tagIn,
	chooseBlitzCategory,
	ATTACK_STYLES,
	resumeAnswer,
	DEFAULT_SETTINGS,
	draw,
	passTurn,
	pick,
	resolveCheck,
	settingsProblem,
	submitName,
	tick,
	viewFor as gameViewFor,
	type Ctx,
	type GameState,
	type GameView,
	type Outcome,
	type Settings,
	type AnswerCategory,
	type WildcardChoices,
	type DealKind,
	type ShopItemId,
} from './engine';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Letters and digits that can't be mixed up when read aloud or typed (no 0/O, 1/I/L). */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export interface RoomUser {
	/** The account id. */
	id: string;
	/** The display name. */
	name: string;
}

export interface Seat {
	userId: string;
	name: string;
	colour: string;
}

export interface Vote {
	/** Everyone but the player who answered. */
	voters: string[];
	/** User id → yes (true) or no (false). */
	votes: Record<string, boolean>;
	deadline: number;
	/** Friends & Family: everyone must say yes (3.4). Otherwise more than half. */
	unanimous: boolean;
	/** Why the table is voting: Friends & Family, or why the automatic check couldn't decide. */
	reason: string;
}

/** The automatic check in progress: the server is asking Wikidata about the picked person. */
export interface Check {
	/** Identifies this check, so a late answer for an old one is ignored. */
	token: string;
	personId: string;
	label: string;
	image?: string;
	/** If Wikidata hasn't answered by then, the table votes. */
	deadline: number;
}

/** How the last answer was decided, shown to everyone. */
export interface CheckResult {
	person: string;
	country: string;
	category: AnswerCategory;
	accepted: boolean;
	/** E.g. "Lionel Messi: Argentina, association football player" or "Not from Brazil (citizenship: Argentina)". */
	reason: string;
	image?: string;
	/** Decided by a vote (Friends & Family, or the check couldn't decide). */
	vote?: VoteResult;
}

export interface VoteResult {
	accepted: boolean;
	yes: number;
	no: number;
	/** Votes not cast in time (counted as yes). */
	missing: number;
}

export interface RoomState {
	code: string;
	/** The host's user id (1.2). If the host leaves the lobby, the next seat becomes host. */
	hostId: string;
	createdAt: number;
	phase: 'lobby' | 'playing' | 'over';
	/** Up to 5 seats in join order. In a game, seat i is engine player `p${i + 1}`. */
	seats: Seat[];
	settings: Settings;
	game: GameState | null;
	/** The automatic check in progress. */
	check: Check | null;
	/** The answer being voted on. */
	vote: Vote | null;
	/** How the last answer was decided, for showing to everyone. */
	lastResult: CheckResult | null;
	/** User ids with at least one open connection. */
	online: string[];
	/** User id → when their last connection closed. */
	away: Record<string, number>;
	/** Open Season online (6.4): the answers being checked right now, by user id. */
	races?: Record<string, Check>;
}

export type Intent =
	| { t: 'colour'; colour: string }
	| { t: 'settings'; settings: Settings }
	| { t: 'start' }
	| { t: 'leave' }
	| { t: 'lobby' }
	| { t: 'draw' }
	| { t: 'pick'; country: string }
	| { t: 'name'; person: string }
	| { t: 'vote'; accept: boolean }
	/** Play a wildcard from your hand (section 6). */
	| ({ t: 'play'; wildcard: WildcardId } & Omit<WildcardChoices, 'together'>)
	/** Spy: put the cards back in this order. */
	| { t: 'arrange'; order: number[] }
	/** KnowItAll: the category you choose. */
	| { t: 'category'; category: Category }
	/** 9.3–9.6: buy something in the shop (a defence: on which of your countries). */
	| { t: 'buy'; item: ShopItemId; country?: string }
	/** 7, 9.4: attack a country with Fame (or 9.7's free attack). The Attack and Navy wildcards go through 'play'. */
	| { t: 'attack'; country: string; free?: boolean }
	/** 9.3 Scouts: the duel's category. */
	| { t: 'scout'; category: Category }
	/** Duel: give up this go. */
	| { t: 'giveup' }
	/** After attacking: end the turn. */
	| { t: 'endturn' }
	/** 4.8: offer a blocking neighbour Fame for a Passage or a Buy-out. */
	| { t: 'offer'; kind: DealKind; to: string; fame: number; country?: string }
	/** 4.8: accept or refuse the offer made to you. */
	| { t: 'respond'; accept: boolean }
	/** 8.1: accept or refuse the alliance offered to you. */
	| { t: 'ally'; accept: boolean }
	/** 8.4: end your alliance at the start of your turn. */
	| { t: 'endalliance' }
	/** 8.2: tag in for your ally in a duel or Blitz. */
	| { t: 'tagin' }
	/** 7.6 Blitz: switch to another category. */
	| { t: 'blitzcat'; category: Category };

export interface RoomOutcome {
	room: RoomState;
	error?: string;
}

const fail = (room: RoomState, error: string): RoomOutcome => ({ room, error });

/** The engine's id for a seat, and back. */
export const playerIdOfSeat = (index: number) => `p${index + 1}`;
export const seatIndexOf = (room: { seats: Seat[] }, userId: string) => room.seats.findIndex((s) => s.userId === userId);
export function userOfPlayer(room: { seats: Seat[] }, playerId: string): string | undefined {
	return room.seats[Number(playerId.slice(1)) - 1]?.userId;
}
export function playerOfUser(room: { seats: Seat[] }, userId: string): string | undefined {
	const i = seatIndexOf(room, userId);
	return i >= 0 ? playerIdOfSeat(i) : undefined;
}

// ---------------------------------------------------------------------------
// Room codes
// ---------------------------------------------------------------------------

export function makeRoomCode(rng: () => number): string {
	let code = '';
	for (let i = 0; i < CONFIG.roomCodeLength; i++) {
		code += ROOM_CODE_ALPHABET[Math.floor(rng() * ROOM_CODE_ALPHABET.length) % ROOM_CODE_ALPHABET.length];
	}
	return code;
}

/** Tidies what someone typed ("kq7xm ", "KQ7-XM") and checks it could be a room code. */
export function parseRoomCode(input: string): string | null {
	const code = input.toUpperCase().replace(/[^A-Z0-9]/g, '');
	if (code.length !== CONFIG.roomCodeLength) return null;
	return [...code].every((c) => ROOM_CODE_ALPHABET.includes(c)) ? code : null;
}

// ---------------------------------------------------------------------------
// Lobby
// ---------------------------------------------------------------------------

export function createRoom(code: string, host: RoomUser, now: number): RoomState {
	return {
		code,
		hostId: host.id,
		createdAt: now,
		phase: 'lobby',
		seats: [{ userId: host.id, name: host.name, colour: CONFIG.playerColours[0] }],
		settings: { ...DEFAULT_SETTINGS },
		game: null,
		vote: null,
		check: null,
		lastResult: null,
		online: [],
		away: {},
	};
}

/**
 * A player opens a connection. Someone already seated goes back to their seat
 * (refresh, reconnect). In the lobby, a newcomer takes the next free seat and a
 * free colour. When the room is full or the game has started, newcomers watch.
 */
export function connect(room: RoomState, user: RoomUser): RoomOutcome {
	let next: RoomState = {
		...room,
		online: room.online.includes(user.id) ? room.online : [...room.online, user.id],
		away: withoutKey(room.away, user.id),
	};
	const seat = seatIndexOf(next, user.id);
	if (seat >= 0) {
		// Keep the display name up to date in the lobby (in a game, the engine has the name).
		if (next.phase === 'lobby' && next.seats[seat].name !== user.name) {
			next = { ...next, seats: next.seats.map((s, i) => (i === seat ? { ...s, name: user.name } : s)) };
		}
		return { room: next };
	}
	if (next.phase !== 'lobby') return { room: next, error: 'The game has already started. You can watch.' };
	if (next.seats.length >= CONFIG.maxPlayers) return { room: next, error: 'The room is full. You can watch.' };
	const colour = CONFIG.playerColours.find((c) => !next.seats.some((s) => s.colour === c))!;
	return { room: { ...next, seats: [...next.seats, { userId: user.id, name: user.name, colour }] } };
}

/** A connection closes. `stillConnected`: the player has another tab open. */
export function disconnect(room: RoomState, userId: string, now: number, stillConnected = false): RoomState {
	if (stillConnected) return room;
	return { ...room, online: room.online.filter((id) => id !== userId), away: { ...room.away, [userId]: now } };
}

/** After the room object wakes up, the open connections are the truth about who is online. */
export function syncOnline(room: RoomState, connected: readonly string[], now: number): RoomState {
	const online = [...new Set(connected)];
	const away = { ...room.away };
	for (const id of room.online) if (!online.includes(id) && !(id in away)) away[id] = now;
	for (const id of online) delete away[id];
	return { ...room, online, away };
}

function chooseColour(room: RoomState, userId: string, colour: string): RoomOutcome {
	if (room.phase !== 'lobby') return fail(room, 'Colours are chosen in the lobby.');
	const seat = seatIndexOf(room, userId);
	if (seat < 0) return fail(room, 'You don’t have a seat.');
	if (!(CONFIG.playerColours as readonly string[]).includes(colour)) return fail(room, 'That isn’t a player colour.');
	if (room.seats.some((s, i) => i !== seat && s.colour === colour)) return fail(room, 'Someone else has that colour.');
	return { room: { ...room, seats: room.seats.map((s, i) => (i === seat ? { ...s, colour } : s)) } };
}

function changeSettings(room: RoomState, userId: string, settings: Settings): RoomOutcome {
	if (room.phase !== 'lobby') return fail(room, 'Settings are chosen in the lobby.');
	if (userId !== room.hostId) return fail(room, 'Only the host can change the settings.');
	const clean: Settings = {
		mode: 'slow',
		timeLimitMinutes: Number(settings?.timeLimitMinutes),
		answerSeconds: Number(settings?.answerSeconds),
		friendsFamily: settings?.friendsFamily === true,
		freePlacement: settings?.freePlacement === true,
		...(settings?.testMode === true ? { testMode: true } : {}),
		attackStyle: ATTACK_STYLES.includes(settings?.attackStyle as never) ? settings.attackStyle : 'duel',
	};
	const problem = settingsProblem(clean);
	if (problem) return fail(room, problem);
	return { room: { ...room, settings: clean } };
}

/** Leaving the lobby frees the seat. If the host leaves, the next player becomes host. */
function leave(room: RoomState, userId: string): RoomOutcome {
	if (room.phase === 'playing') return fail(room, 'You can’t leave a game in progress. Close the tab to step away.');
	const seats = room.seats.filter((s) => s.userId !== userId);
	const hostId = userId === room.hostId ? (seats[0]?.userId ?? room.hostId) : room.hostId;
	return { room: { ...room, seats, hostId } };
}

/** The host starts the game with everyone seated (2 to 5 players). */
function start(room: RoomState, userId: string, ctx: Ctx): RoomOutcome {
	if (room.phase !== 'lobby') return fail(room, 'The game has already started.');
	if (userId !== room.hostId) return fail(room, 'Only the host can start the game.');
	// Two accounts can share a display name; the engine needs different names.
	const seen = new Map<string, number>();
	const players = room.seats.map((s) => {
		const key = s.name.trim().toLowerCase();
		const n = (seen.get(key) ?? 0) + 1;
		seen.set(key, n);
		return { name: n === 1 ? s.name : `${s.name} (${n})`, colour: s.colour };
	});
	const { state, error } = createGame(players, room.settings, ctx);
	if (!state) return fail(room, error?.message ?? 'The game could not start.');
	return { room: { ...room, phase: 'playing', game: state, check: null, vote: null, lastResult: null } };
}

/** After a game, the host takes everyone back to the lobby for another one. */
function backToLobby(room: RoomState, userId: string): RoomOutcome {
	if (room.phase !== 'over') return fail(room, 'The game isn’t over.');
	if (userId !== room.hostId) return fail(room, 'Only the host can do that.');
	return { room: { ...room, phase: 'lobby', game: null, check: null, vote: null, lastResult: null } };
}

// ---------------------------------------------------------------------------
// Voting on answers
// ---------------------------------------------------------------------------

/**
 * The result of a vote, or null while it's still open. Missing votes count as
 * yes once the vote is `final` (the timer ran out). A vote ends early as soon
 * as its result can't change.
 */
export function voteResult(vote: Vote, final: boolean): VoteResult | null {
	const n = vote.voters.length;
	const cast = vote.voters.filter((id) => id in vote.votes);
	const yes = cast.filter((id) => vote.votes[id]).length;
	const no = cast.length - yes;
	const missing = n - cast.length;
	const result = (accepted: boolean): VoteResult => ({ accepted, yes, no, missing: accepted || final ? missing : 0 });
	if (vote.unanimous) {
		if (no > 0) return result(false);
		if (missing === 0 || final) return result(true);
		return null;
	}
	const needed = Math.floor(n / 2) + 1; // more than half
	if (yes >= needed) return result(true);
	if (yes + missing < needed) return result(false);
	if (final) return result(true); // the missing votes count as yes, which makes enough
	return null;
}

function openVote(room: RoomState, now: number, reason: string, ctx?: Ctx): RoomState {
	const game = room.game!;
	if (game.step.name !== 'check') return room;
	const answerer = userOfPlayer(room, actingPlayerId(game));
	// A duel or Blitz (owner's decision): only players outside it vote (not an ally who tagged in either); with none, the answer counts.
	const fight = (game.step.purpose === 'duel' || game.step.purpose === 'blitz') && game.attack;
	const duelists = fight ? [game.attack!.attacker, game.attack!.defender].map((p) => userOfPlayer(room, p)).concat(answerer) : [answerer];
	const voters = room.seats.map((s) => s.userId).filter((id) => !duelists.includes(id));
	if (voters.length === 0 && fight && ctx) {
		const { person, country, category } = game.step;
		const outcome = resolveCheck(game, actingPlayerId(game), true, ctx);
		return withGame(
			{ ...room, check: null, vote: null, lastResult: { person, country, category, accepted: true, reason: `${reason} Nobody outside the duel can vote, so it counts.` } },
			outcome.state,
		);
	}
	return {
		...room,
		check: null,
		vote: {
			voters,
			votes: {},
			deadline: now + CONFIG.voteSeconds * 1000,
			unanimous: game.step.category === 'friends-family',
			reason,
		},
	};
}

/** Closes the vote if its result is known (or `final`), and tells the engine. */
function settleVote(room: RoomState, ctx: Ctx, final: boolean): RoomState {
	const game = room.game;
	if (!room.vote || !game || game.step.name !== 'check') return room;
	const result = voteResult(room.vote, final);
	if (!result) return room;
	const { person, country, category } = game.step;
	const outcome = resolveCheck(game, actingPlayerId(game), result.accepted, ctx);
	const reason = `${result.yes} ✅ ${result.no} ❌${result.missing > 0 ? ` (${result.missing} didn’t vote, counted as ✅)` : ''}`;
	return withGame({ ...room, vote: null, lastResult: { person, country, category, accepted: result.accepted, reason, vote: result } }, outcome.state);
}

// ---------------------------------------------------------------------------
// The automatic name check (Phase 5)
// ---------------------------------------------------------------------------

/** Can this player search for a name now? (Their turn, naming, not Friends & Family.) */
export function searchProblem(room: RoomState, userId: string, now = 0): string | null {
	const game = room.game;
	if (room.phase !== 'playing' || !game) return 'No game is being played.';
	// Open Season: every player races at once.
	if (game.step.name === 'race') {
		const playerId = playerOfUser(room, userId);
		if (!playerId) return 'You’re watching this game.';
		if (room.races?.[userId]) return 'Your answer is being checked.';
		return raceProblem(game, playerId, now);
	}
	if (playerOfUser(room, userId) !== actingPlayerId(game)) return 'It isn’t your turn.';
	if (game.step.name !== 'name') return 'You can’t name someone now.';
	if (game.step.category === 'friends-family') return 'Friends & Family names are typed in and voted on.';
	return null;
}

/**
 * The player picked a person from the search results: the answer goes in
 * (refused if that person has been named already, 2.4, by their Wikidata ID)
 * and the automatic check starts. The room object then asks Wikidata and calls finishCheck.
 */
export function startCheck(
	room: RoomState,
	userId: string,
	person: { id: string; label: string; image?: string },
	token: string,
	ctx: Ctx,
): RoomOutcome {
	const moved = advance(room, ctx);
	const problem = searchProblem(moved, userId, ctx.now);
	if (problem) return fail(moved, problem);
	const playerId = playerOfUser(moved, userId)!;
	const check: Check = { token, personId: person.id, label: person.label, image: person.image, deadline: ctx.now + CONFIG.checkSeconds * 1000 };
	if (moved.game!.step.name === 'race') {
		const used = raceProblem(moved.game!, playerId, ctx.now, String(person.label), person.id);
		if (used) return fail(moved, used);
		return { room: { ...moved, races: { ...moved.races, [userId]: check } } };
	}
	const outcome = submitName(moved.game!, playerId, String(person.label).slice(0, 100), ctx, person.id);
	let next = withGame(moved, outcome.state);
	if (outcome.error) return { room: next, error: outcome.error.message };
	next = {
		...next,
		lastResult: null,
		check,
	};
	return { room: next };
}

/** What the check decided, or that it couldn't (then the table votes). */
export type CheckVerdict = { decided: true; accepted: boolean; reason: string } | { decided: false; reason: string };

/** The check's answer arrives. Ignored if it's for an old check (timed out, turn over). */
export function finishCheck(room: RoomState, token: string, verdict: CheckVerdict, ctx: Ctx): RoomState {
	const game = room.game;
	const racer = Object.entries(room.races ?? {}).find(([, c]) => c.token === token);
	if (racer && game) return finishRace(room, racer[0], racer[1], verdict, ctx);
	if (!room.check || room.check.token !== token || !game || game.step.name !== 'check') return room;
	if (!verdict.decided) return openVote(room, ctx.now, `Couldn’t check automatically: ${verdict.reason}.`, ctx);
	const { person, country, category } = game.step;
	const outcome = resolveCheck(game, actingPlayerId(game), verdict.accepted, ctx);
	return withGame(
		{ ...room, check: null, lastResult: { person, country, category, accepted: verdict.accepted, reason: verdict.reason, image: room.check.image } },
		outcome.state,
	);
}

/**
 * An Open Season answer was checked: the first accepted one wins the country.
 * One the check can't decide counts as a miss (no vote in a race); the player may try again.
 */
function finishRace(room: RoomState, userId: string, check: Check, verdict: CheckVerdict, ctx: Ctx): RoomState {
	const { [userId]: _, ...races } = room.races ?? {};
	const game = room.game!;
	const next: RoomState = { ...room, races };
	const playerId = playerOfUser(room, userId);
	if (game.step.name !== 'race' || !playerId) return next;
	const accepted = verdict.decided && verdict.accepted;
	const reason = verdict.decided ? verdict.reason : `Couldn’t check: ${verdict.reason}`;
	const outcome = resolveRace(game, playerId, check.label, accepted, ctx, check.personId);
	if (outcome.error) return next;
	return withGame(
		{ ...next, lastResult: { person: check.label, country: game.step.country, category: 'any', accepted, reason, image: check.image } },
		outcome.state,
	);
}

/**
 * Wikipedia couldn't be searched: the typed name goes in as it is and the table
 * votes on it, so the game never gets stuck.
 */
export function nameWithVote(room: RoomState, userId: string, person: string, reason: string, ctx: Ctx): RoomOutcome {
	const moved = advance(room, ctx);
	const problem = searchProblem(moved, userId, ctx.now);
	if (problem) return fail(moved, problem);
	// No vote in an Open Season race: just try again.
	if (moved.game!.step.name === 'race') return fail(moved, 'Couldn’t search Wikipedia right now. Try again.');
	const outcome = submitName(moved.game!, playerOfUser(moved, userId)!, String(person).slice(0, 100), ctx);
	const next = withGame(moved, outcome.state);
	if (outcome.error) return { room: next, error: outcome.error.message };
	return { room: openVote({ ...next, lastResult: null }, ctx.now, reason, ctx) };
}

// ---------------------------------------------------------------------------
// What each player is sent (2.6: wildcard hands are secret)
// ---------------------------------------------------------------------------

export interface RoomView extends Omit<RoomState, 'game' | 'check' | 'races'> {
	game: GameView | null;
	check: Omit<Check, 'token'> | null;
	/** Open Season: who has an answer being checked right now (user id → who they picked). */
	racing: Record<string, string>;
}

/** The room as one player may see it: other players' wildcards show only as a count. */
export function viewFor(room: RoomState, userId: string): RoomView {
	const { check, races, ...rest } = room;
	return {
		...rest,
		racing: Object.fromEntries(Object.entries(races ?? {}).map(([id, c]) => [id, c.label])),
		check: check ? { personId: check.personId, label: check.label, image: check.image, deadline: check.deadline } : null,
		game: room.game ? gameViewFor(room.game, playerOfUser(room, userId) ?? null) : null,
	};
}

function castVote(room: RoomState, userId: string, accept: boolean, ctx: Ctx): RoomOutcome {
	if (!room.vote) return fail(room, 'There’s nothing to vote on.');
	if (!room.vote.voters.includes(userId)) return fail(room, 'You don’t vote on your own answer.');
	if (userId in room.vote.votes) return fail(room, 'You’ve already voted.');
	if (typeof accept !== 'boolean') return fail(room, 'Invalid vote.');
	const voted: RoomState = { ...room, vote: { ...room.vote, votes: { ...room.vote.votes, [userId]: accept } } };
	return { room: settleVote(voted, ctx, false) };
}

// ---------------------------------------------------------------------------
// Time: the engine's clocks, the vote timer and away players
// ---------------------------------------------------------------------------

const KEEP_LOG = 60;

/** Stores a new engine state: trims the log (only the latest events are shown) and notices the end. */
function withGame(room: RoomState, game: GameState): RoomState {
	const trimmed = game.log.length > KEEP_LOG ? { ...game, log: game.log.slice(-KEEP_LOG) } : game;
	const races = trimmed.step.name === 'race' ? room.races : undefined;
	return { ...room, game: trimmed, phase: trimmed.step.name === 'over' ? 'over' : room.phase, races };
}

/** When the current player's turn passes because they're away, or null if it doesn't. */
export function awayTurnDeadline(room: RoomState): number | null {
	const game = room.game;
	if (room.phase !== 'playing' || !game) return null;
	// The naming step has its own answer timer in the engine; the check is the vote.
	if (game.step.name !== 'draw' && game.step.name !== 'pick' && game.step.name !== 'choose' && game.step.name !== 'spy') return null;
	const userId = userOfPlayer(room, currentPlayerId(game));
	if (!userId || room.online.includes(userId)) return null;
	const turnStarted = game.log.findLast((e) => e.type === 'turn')?.at ?? game.startedAt;
	const since = Math.max(turnStarted, room.away[userId] ?? turnStarted);
	return since + game.settings.answerSeconds * 1000;
}

/** Moves every clock on to ctx.now. Called before every action and by the alarm. */
export function advance(room: RoomState, ctx: Ctx): RoomState {
	if (room.phase !== 'playing' || !room.game) return room;
	let next = withGame(room, tick(room.game, ctx));
	// The automatic check took too long: the table votes instead.
	if (next.check && ctx.now >= next.check.deadline) {
		next = finishCheck(next, next.check.token, { decided: false, reason: 'Wikidata took too long to answer' }, ctx);
	}
	if (next.vote && ctx.now >= next.vote.deadline) next = settleVote(next, ctx, true);
	for (const c of Object.values(next.races ?? {})) {
		if (ctx.now >= c.deadline) next = finishCheck(next, c.token, { decided: false, reason: 'Wikidata took too long to answer' }, ctx);
	}
	const awayDeadline = awayTurnDeadline(next);
	if (awayDeadline !== null && ctx.now >= awayDeadline && next.game) {
		next = withGame(next, passTurn(next.game, currentPlayerId(next.game), ctx).state);
	}
	return next;
}

/** The next moment something happens on its own (for the room's alarm), or null. */
export function nextAlarm(room: RoomState): number | null {
	const game = room.game;
	if (room.phase !== 'playing' || !game) return null;
	const times: number[] = [];
	if (!game.timeUp) times.push(game.endsAt);
	if (game.step.name === 'name') times.push(game.step.paused ? game.step.paused.resumeBy : game.step.deadline);
	if (game.step.name === 'backup' || game.step.name === 'shield' || game.step.name === 'race' || game.step.name === 'offer' || game.step.name === 'scout' || game.step.name === 'alliance') {
		times.push(game.step.deadline);
	}
	for (const c of Object.values(room.races ?? {})) times.push(c.deadline);
	if (room.check) times.push(room.check.deadline);
	if (room.vote) times.push(room.vote.deadline);
	const away = awayTurnDeadline(room);
	if (away !== null) times.push(away);
	return times.length > 0 ? Math.min(...times) : null;
}

// ---------------------------------------------------------------------------
// Everything a player can send
// ---------------------------------------------------------------------------

/** Applies one player's intent. Clocks are moved on first, so a late action is judged fairly. */
export function act(room: RoomState, userId: string, intent: Intent, ctx: Ctx): RoomOutcome {
	const moved = advance(room, ctx);
	switch (intent?.t) {
		case 'colour':
			return chooseColour(moved, userId, intent.colour);
		case 'settings':
			return changeSettings(moved, userId, intent.settings);
		case 'start':
			return start(moved, userId, ctx);
		case 'leave':
			return leave(moved, userId);
		case 'lobby':
			return backToLobby(moved, userId);
		case 'play':
			return wildcardAction(moved, userId, ctx, (game, playerId) =>
				playWildcard(game, playerId, intent.wildcard, ctx, {
					country: typeof intent.country === 'string' ? intent.country : undefined,
					give: typeof intent.give === 'string' ? intent.give : undefined,
					category: typeof intent.category === 'string' ? intent.category : undefined,
					player: typeof intent.player === 'string' ? intent.player : undefined,
					// Online, Open Season is a race: everyone answers at once.
					together: true,
				}),
			);
		case 'arrange':
			return wildcardAction(moved, userId, ctx, (game, playerId) =>
				arrangeSpy(game, playerId, Array.isArray(intent.order) ? intent.order.map(Number) : [], ctx),
			);
		case 'category':
			return wildcardAction(moved, userId, ctx, (game, playerId) => chooseCategory(game, playerId, intent.category, ctx));
		case 'vote':
			return castVote(moved, userId, intent.accept, ctx);
		case 'buy':
			return wildcardAction(moved, userId, ctx, (game, playerId) =>
				buy(game, playerId, intent.item, ctx, typeof intent.country === 'string' ? intent.country : undefined),
			);
		case 'attack':
			return wildcardAction(moved, userId, ctx, (game, playerId) => attack(game, playerId, String(intent.country), ctx, intent.free === true ? 'free' : 'fame'));
		case 'scout':
			return wildcardAction(moved, userId, ctx, (game, playerId) => chooseScoutCategory(game, playerId, intent.category, ctx));
		case 'giveup':
			return wildcardAction(moved, userId, ctx, (game, playerId) => giveUp(game, playerId, ctx));
		case 'endturn':
			return wildcardAction(moved, userId, ctx, (game, playerId) => endTurnAfterAttack(game, playerId, ctx));
		case 'offer':
			return wildcardAction(moved, userId, ctx, (game, playerId) =>
				makeOffer(
					game,
					playerId,
					{
						kind: intent.kind,
						to: String(intent.to),
						fame: Number(intent.fame),
						...(typeof intent.country === 'string' ? { country: intent.country } : {}),
					},
					ctx,
				),
			);
		case 'respond':
			return wildcardAction(moved, userId, ctx, (game, playerId) => respondOffer(game, playerId, intent.accept === true, ctx));
		case 'ally':
			return wildcardAction(moved, userId, ctx, (game, playerId) => respondAlliance(game, playerId, intent.accept === true, ctx));
		case 'endalliance':
			return wildcardAction(moved, userId, ctx, (game, playerId) => endAlliance(game, playerId, ctx));
		case 'tagin':
			return wildcardAction(moved, userId, ctx, (game, playerId) => tagIn(game, playerId, ctx));
		case 'blitzcat':
			return wildcardAction(moved, userId, ctx, (game, playerId) => chooseBlitzCategory(game, playerId, intent.category, ctx));
		case 'draw':
		case 'pick':
		case 'name':
			return gameAction(moved, userId, intent, ctx);
		default:
			return fail(moved, 'Unknown action.');
	}
}

function gameAction(room: RoomState, userId: string, intent: Extract<Intent, { t: 'draw' | 'pick' | 'name' }>, ctx: Ctx): RoomOutcome {
	if (room.phase !== 'playing' || !room.game) return fail(room, 'No game is being played.');
	const playerId = playerOfUser(room, userId);
	if (!playerId) return fail(room, 'You’re watching this game.');
	// Typed names are only for Friends & Family (a vote, 3.4). Everyone else is
	// searched for and picked, then checked automatically (startCheck).
	if (intent.t === 'name' && room.game.step.name === 'name' && room.game.step.category !== 'friends-family') {
		return fail(room, 'Search for the person and pick them from the list.');
	}
	let outcome: Outcome;
	if (intent.t === 'draw') outcome = draw(room.game, playerId, ctx);
	else if (intent.t === 'pick') outcome = pick(room.game, playerId, String(intent.country), ctx);
	else outcome = submitName(room.game, playerId, String(intent.person ?? '').slice(0, 100), ctx);
	let next = withGame(room, outcome.state);
	if (!outcome.error && intent.t === 'name') {
		next = openVote({ ...next, lastResult: null }, ctx.now, 'Friends & Family: everyone must know this person.');
	}
	return { room: next, error: outcome.error?.message };
}

// ---------------------------------------------------------------------------

/**
 * Playing a wildcard, choosing KnowItAll's category, shopping, offers and answering
 * them: any seated player (Back-Up is played on others' turns; an offer is answered by the neighbour).
 */
function wildcardAction(room: RoomState, userId: string, ctx: Ctx, run: (game: GameState, playerId: string) => Outcome): RoomOutcome {
	if (room.phase !== 'playing' || !room.game) return fail(room, 'No game is being played.');
	const playerId = playerOfUser(room, userId);
	if (!playerId) return fail(room, 'You’re watching this game.');
	const outcome = run(room.game, playerId);
	return { room: withGame(room, outcome.state), error: outcome.error?.message };
}

// ---------------------------------------------------------------------------
// Pausing the answer timer while the server searches (Phase 6a)
// ---------------------------------------------------------------------------

/** The search for people starts: the answer timer stops, so slow Wikipedia never eats the player's time. */
export function pauseForSearch(room: RoomState, userId: string, ctx: Ctx): RoomOutcome {
	const moved = advance(room, ctx);
	const problem = searchProblem(moved, userId, ctx.now);
	if (problem) return fail(moved, problem);
	// Open Season is a race with one shared timer: it doesn't stop for one player's search.
	if (moved.game!.step.name === 'race') return { room: moved };
	return { room: withGame(moved, pauseAnswer(moved.game!, ctx)) };
}

/** The list of people is ready: the answer timer runs again from where it stopped. */
export function resumeAfterSearch(room: RoomState, ctx: Ctx): RoomState {
	if (room.phase !== 'playing' || !room.game) return room;
	return advance(withGame(room, resumeAnswer(room.game, ctx)), ctx);
}

function withoutKey<T>(record: Record<string, T>, key: string): Record<string, T> {
	if (!(key in record)) return record;
	const { [key]: _, ...rest } = record;
	return rest;
}
