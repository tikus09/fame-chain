// Online room rules (Phase 4): seats, the lobby, voting on answers, who is
// online, and when the next timer is due. Pure functions like the engine: the
// RoomDurableObject (src/server/room-object.ts) calls them and stores the result.
// The game itself is shared/engine.ts, unchanged.
//
// Owner decisions for online play:
//   - Until the Wikipedia check (Phase 5), the other players vote on each answer.
//     It passes if more than half of them vote yes; with 2 players the opponent
//     decides. Friends & Family stays unanimous (3.4). Votes have a timer and a
//     missing vote counts as yes.
//   - A player who is disconnected on their turn loses the turn once the answer
//     timer's worth of time has passed.
import { CONFIG } from './config';
import {
	createGame,
	currentPlayerId,
	DEFAULT_SETTINGS,
	draw,
	passTurn,
	pick,
	resolveCheck,
	settingsProblem,
	submitName,
	tick,
	type Ctx,
	type GameState,
	type Outcome,
	type Settings,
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
	/** The answer being voted on. */
	vote: Vote | null;
	/** The result of the last vote, for showing to everyone. */
	lastVote: (VoteResult & { person: string; country: string }) | null;
	/** User ids with at least one open connection. */
	online: string[];
	/** User id → when their last connection closed. */
	away: Record<string, number>;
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
	| { t: 'vote'; accept: boolean };

export interface RoomOutcome {
	room: RoomState;
	error?: string;
}

const fail = (room: RoomState, error: string): RoomOutcome => ({ room, error });

/** The engine's id for a seat, and back. */
export const playerIdOfSeat = (index: number) => `p${index + 1}`;
export const seatIndexOf = (room: RoomState, userId: string) => room.seats.findIndex((s) => s.userId === userId);
export function userOfPlayer(room: RoomState, playerId: string): string | undefined {
	return room.seats[Number(playerId.slice(1)) - 1]?.userId;
}
export function playerOfUser(room: RoomState, userId: string): string | undefined {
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
		lastVote: null,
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
	return { room: { ...room, phase: 'playing', game: state, vote: null, lastVote: null } };
}

/** After a game, the host takes everyone back to the lobby for another one. */
function backToLobby(room: RoomState, userId: string): RoomOutcome {
	if (room.phase !== 'over') return fail(room, 'The game isn’t over.');
	if (userId !== room.hostId) return fail(room, 'Only the host can do that.');
	return { room: { ...room, phase: 'lobby', game: null, vote: null, lastVote: null } };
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

function openVote(room: RoomState, now: number): RoomState {
	const game = room.game!;
	if (game.step.name !== 'check') return room;
	const answerer = userOfPlayer(room, currentPlayerId(game));
	return {
		...room,
		vote: {
			voters: room.seats.map((s) => s.userId).filter((id) => id !== answerer),
			votes: {},
			deadline: now + CONFIG.voteSeconds * 1000,
			unanimous: game.step.category === 'friends-family',
		},
	};
}

/** Closes the vote if its result is known (or `final`), and tells the engine. */
function settleVote(room: RoomState, ctx: Ctx, final: boolean): RoomState {
	const game = room.game;
	if (!room.vote || !game || game.step.name !== 'check') return room;
	const result = voteResult(room.vote, final);
	if (!result) return room;
	const { person, country } = game.step;
	const outcome = resolveCheck(game, currentPlayerId(game), result.accepted, ctx);
	return withGame({ ...room, vote: null, lastVote: { ...result, person, country } }, outcome.state);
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
	return { ...room, game: trimmed, phase: trimmed.step.name === 'over' ? 'over' : room.phase };
}

/** When the current player's turn passes because they're away, or null if it doesn't. */
export function awayTurnDeadline(room: RoomState): number | null {
	const game = room.game;
	if (room.phase !== 'playing' || !game) return null;
	// The naming step has its own answer timer in the engine; the check is the vote.
	if (game.step.name !== 'draw' && game.step.name !== 'pick') return null;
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
	if (next.vote && ctx.now >= next.vote.deadline) next = settleVote(next, ctx, true);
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
	if (game.step.name === 'name') times.push(game.step.deadline);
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
		case 'vote':
			return castVote(moved, userId, intent.accept, ctx);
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
	let outcome: Outcome;
	if (intent.t === 'draw') outcome = draw(room.game, playerId, ctx);
	else if (intent.t === 'pick') outcome = pick(room.game, playerId, String(intent.country), ctx);
	else outcome = submitName(room.game, playerId, String(intent.person ?? '').slice(0, 100), ctx);
	let next = withGame(room, outcome.state);
	if (!outcome.error && intent.t === 'name') next = openVote({ ...next, lastVote: null }, ctx.now);
	return { room: next, error: outcome.error?.message };
}

// ---------------------------------------------------------------------------

function withoutKey<T>(record: Record<string, T>, key: string): Record<string, T> {
	if (!(key in record)) return record;
	const { [key]: _, ...rest } = record;
	return rest;
}
