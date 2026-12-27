// The Fame Chain rules engine: Slow-paced core (Phase 3).
//
// Pure functions only: no DOM, no network, no clock, no Math.random. Everything
// that changes from run to run (the time, randomness, the map) comes in through
// `ctx`, so the same code runs in the hot-seat page, in the server (Phase 4)
// and in the tests. Every action takes the current state and returns a new
// one; the old state is never changed.
//
// Section numbers refer to docs/GAME_RULES.md. Decisions the owner made where
// the rulebook was open:
//   - 2.4: only ACCEPTED names count as used; a rejected name can be tried again.
//   - 2.5: after a failed claim the country simply stays free. The next player
//          draws as usual and may pick it only if it's a legal pick for them.
//   - 4.8: until Fame and wildcards exist, a boxed-in player still draws; with a
//          category card their turn passes with no claim.
//   - 5.3: until the owner provides the starred countries and continents, every
//          country is worth 1 point (see STARRED_COUNTRIES / CONTINENT_OF in config).
import {
	CATEGORIES,
	CONFIG,
	CONTINENT_OF,
	STARRED_COUNTRIES,
	WILDCARDS,
	type Category,
	type Continent,
	type WildcardId,
} from './config';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** The map the engine plays on: from public/assets/map/countries.json. */
export interface MapData {
	codes: readonly string[];
	/** Code → neighbouring codes (land borders and sea routes, 4.4). */
	neighbours: Readonly<Record<string, readonly string[]>>;
}

/** Everything that comes from outside: the map, randomness (0 ≤ x < 1) and the time (ms). */
export interface Ctx {
	map: MapData;
	rng: () => number;
	now: number;
}

/** Room settings (section 10) that Phase 3 uses. */
export interface Settings {
	mode: 'slow';
	timeLimitMinutes: number;
	answerSeconds: number;
	/** Off: Friends & Family cards are drawn again. */
	friendsFamily: boolean;
	/** On: claim any free country, no need to be next to yours. */
	freePlacement: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
	mode: 'slow',
	timeLimitMinutes: CONFIG.timeLimitMinutes,
	answerSeconds: CONFIG.answerSeconds,
	friendsFamily: true,
	freePlacement: false,
};

export interface Player {
	id: string;
	name: string;
	colour: string;
	/** Wildcards held (2.2, 2.3: no hand limit). Playing them comes in Phase 6. */
	hand: WildcardId[];
	/** The names box (1.6): every person this player has named and had accepted. */
	names: string[];
	/** Turns finished, for the peace period (7.1). */
	turnsTaken: number;
	/** Fame (section 9), Phase 7. Always 0 for now. */
	fame: number;
}

export type Card = { kind: 'category'; category: Category } | { kind: 'wildcard'; wildcard: WildcardId };

/** Where the current turn is (2.1). */
export type Step =
	/** Step 1–2: play a wildcard (optional), then draw. */
	| { name: 'draw' }
	/** KnowItAll (6.4): choose any category instead of drawing. */
	| { name: 'choose' }
	| { name: 'pick'; category: Category }
	| {
			name: 'name';
			category: Category;
			country: string;
			deadline: number;
			/** Who is answering, if not the player whose turn it is (a Back-Up try, 6.4). */
			actor?: string;
			/** The answer timer is paused (online: while the server searches for people). */
			paused?: { remainingMs: number; resumeBy: number };
	  }
	/** Waiting for the answer check (section 3). */
	| { name: 'check'; category: Category; country: string; person: string; personId?: string; actor?: string }
	/**
	 * A short pause after every failed claim (also when nobody holds Back-Up, so it
	 * doesn't give away who does): another player may play Back-Up (6.4).
	 */
	| { name: 'backup'; category: Category; country: string; failedBy: string; deadline: number }
	| { name: 'over' };

/** What the wildcard played this turn changes (6.2 "Changes your turn"). Reset every turn. */
export interface TurnEffects {
	/** The wildcard played at the start of this turn (6.1: one per turn). */
	played: WildcardId | null;
	/** Passport: claim a free country anywhere. */
	anywhere: boolean;
	/** Claims still to make this turn: 1, or 2 with Double Trouble. */
	claimsLeft: number;
}

export const NEW_TURN: TurnEffects = { played: null, anywhere: false, claimsLeft: 1 };

export type GameEvent =
	| { type: 'turn'; player: string; at: number }
	| { type: 'drew'; player: string; card: Card; at: number }
	/** A wildcard was played: shown to everyone (2.6). */
	| { type: 'played'; player: string; wildcard: WildcardId; at: number }
	/** KnowItAll: the category the player chose. */
	| { type: 'chose'; player: string; category: Category; at: number }
	| { type: 'boxed-in'; player: string; at: number }
	/** The turn passed without a claim because the player was away (online rooms). */
	| { type: 'passed'; player: string; at: number }
	| { type: 'picked'; player: string; country: string; at: number }
	| { type: 'claimed'; player: string; country: string; person: string; category: Category; at: number }
	| { type: 'failed'; player: string; country: string; reason: 'rejected' | 'time'; person?: string; at: number }
	| { type: 'time-up'; at: number }
	| { type: 'game-over'; winners: string[]; at: number };

export interface Standing {
	player: string;
	score: number;
	countries: number;
	chain: number;
}

export interface GameResult {
	/** One winner, or several when they share the win (5.5). */
	winners: string[];
	/** Best first. */
	standings: Standing[];
}

export interface GameState {
	settings: Settings;
	/** In seat order (the order they joined, which sets their colour). */
	players: Player[];
	/** Player ids in turn order, picked at random at the start (1.5). */
	turnOrder: string[];
	/** Index into turnOrder of whose turn it is. */
	turnIndex: number;
	/** How many turns have started, counting from 1. */
	turn: number;
	step: Step;
	/** What this turn's wildcard changes (6.2). */
	turnEffects: TurnEffects;
	/** Country code → owner's player id. Free countries aren't listed. */
	owners: Record<string, string>;
	/** Normalized name → who named them and how they wrote it (2.4). */
	usedNames: Record<string, { player: string; person: string }>;
	/** The last failed claim (2.5): that country stayed free. Cleared on the next pick. */
	lastFailed: { country: string; player: string } | null;
	startedAt: number;
	/** When the time limit runs out (5). */
	endsAt: number;
	/** The time ran out: this turn is the last one (5.4). */
	timeUp: boolean;
	result: GameResult | null;
	log: GameEvent[];
}

// ---------------------------------------------------------------------------
// What each player may see (2.6: wildcard hands are secret)
// ---------------------------------------------------------------------------

/** A player as someone else sees them: their wildcards are hidden, only how many. */
export interface PlayerView extends Omit<Player, 'hand'> {
	/** Their wildcards, or null when they belong to someone else (secret). */
	hand: WildcardId[] | null;
	handSize: number;
}

/** A drawn card as someone else sees it: a wildcard without saying which. */
export type CardView = Card | { kind: 'wildcard'; wildcard: null };

export type GameEventView = Exclude<GameEvent, { type: 'drew' }> | { type: 'drew'; player: string; card: CardView; at: number };

/** The game as one player may see it. */
export interface GameView extends Omit<GameState, 'players' | 'log'> {
	players: PlayerView[];
	log: GameEventView[];
}

/**
 * The game as `viewer` may see it (2.6): everything, except other players'
 * wildcards, which show only as a count (also when they draw one). `null`: nobody's hand.
 * A wildcard is shown to everyone when it's played (Phase 6).
 */
export function viewFor(state: GameState, viewer: string | null): GameView {
	return {
		...state,
		players: state.players.map((p) => ({ ...p, hand: p.id === viewer ? p.hand : null, handSize: p.hand.length })),
		log: state.log.map((e) =>
			e.type === 'drew' && e.card.kind === 'wildcard' && e.player !== viewer ? { ...e, card: { kind: 'wildcard', wildcard: null } } : e,
		),
	};
}

export type ErrorCode =
	| 'invalid-setup'
	| 'game-over'
	| 'not-your-turn'
	| 'wrong-step'
	| 'country-not-allowed'
	| 'name-empty'
	| 'name-used'
	| 'cannot-play'
	| 'peace-period'
	| 'not-implemented';

/** What every action returns: the new state, and an error if the action wasn't allowed. */
export interface Outcome {
	state: GameState;
	error?: { code: ErrorCode; message: string };
}

const fail = (state: GameState, code: ErrorCode, message: string): Outcome => ({ state, error: { code, message } });

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

export interface PlayerSetup {
	name: string;
	colour: string;
}

/** What's wrong with these room settings (section 10), or null if they're fine. */
export function settingsProblem(settings: Settings): string | null {
	if (settings.mode !== 'slow') return 'Only Slow-paced is available for now.';
	if (
		!Number.isFinite(settings.timeLimitMinutes) ||
		settings.timeLimitMinutes < CONFIG.timeLimitMinutesMin ||
		settings.timeLimitMinutes > CONFIG.timeLimitMinutesMax
	) {
		return `The time limit must be ${CONFIG.timeLimitMinutesMin} to ${CONFIG.timeLimitMinutesMax} minutes.`;
	}
	if (!(CONFIG.answerSecondsOptions as readonly number[]).includes(settings.answerSeconds)) {
		return `The answer timer must be ${CONFIG.answerSecondsOptions.join(', ')} seconds.`;
	}
	if (typeof settings.friendsFamily !== 'boolean' || typeof settings.freePlacement !== 'boolean') {
		return 'Invalid settings.';
	}
	return null;
}

/** Starts a game: checks the players, shuffles the turn order (1.5) and starts the clock. */
export function createGame(
	players: readonly PlayerSetup[],
	settings: Settings,
	ctx: Pick<Ctx, 'rng' | 'now'>,
): { state?: GameState; error?: { code: 'invalid-setup'; message: string } } {
	const invalid = (message: string) => ({ error: { code: 'invalid-setup' as const, message } });
	if (players.length < CONFIG.minPlayers || players.length > CONFIG.maxPlayers) {
		return invalid(`A game needs ${CONFIG.minPlayers} to ${CONFIG.maxPlayers} players.`);
	}
	const names = players.map((p) => p.name.trim());
	if (names.some((n) => n.length === 0)) return invalid('Every player needs a name.');
	if (new Set(names.map((n) => n.toLowerCase())).size !== names.length) return invalid('Every player needs a different name.');
	if (new Set(players.map((p) => p.colour.toLowerCase())).size !== players.length) {
		return invalid('Every player needs a different colour.');
	}
	const settingsError = settingsProblem(settings);
	if (settingsError) return invalid(settingsError);

	const seated: Player[] = players.map((p, i) => ({
		id: `p${i + 1}`,
		name: names[i],
		colour: p.colour,
		hand: [],
		names: [],
		turnsTaken: 0,
		fame: 0,
	}));
	const turnOrder = shuffle(
		seated.map((p) => p.id),
		ctx.rng,
	);
	return {
		state: {
			settings: { ...settings },
			players: seated,
			turnOrder,
			turnIndex: 0,
			turn: 1,
			step: { name: 'draw' },
			turnEffects: { ...NEW_TURN },
			owners: {},
			usedNames: {},
			lastFailed: null,
			startedAt: ctx.now,
			endsAt: ctx.now + settings.timeLimitMinutes * 60_000,
			timeUp: false,
			result: null,
			log: [{ type: 'turn', player: turnOrder[0], at: ctx.now }],
		},
	};
}

/** Fisher–Yates shuffle with the given randomness. */
export function shuffle<T>(items: readonly T[], rng: () => number): T[] {
	const out = [...items];
	for (let i = out.length - 1; i > 0; i--) {
		const j = Math.floor(rng() * (i + 1));
		[out[i], out[j]] = [out[j], out[i]];
	}
	return out;
}

// ---------------------------------------------------------------------------
// Reading the state
// ---------------------------------------------------------------------------

export const currentPlayerId = (state: Pick<GameState, 'turnOrder' | 'turnIndex'>): string => state.turnOrder[state.turnIndex];
export const getPlayer = <P extends { id: string }>(state: { players: P[] }, id: string): P => state.players.find((p) => p.id === id)!;
export const countriesOf = (state: Pick<GameState, 'owners'>, playerId: string): string[] =>
	Object.keys(state.owners).filter((code) => state.owners[code] === playerId);

/** Who is answering now: a Back-Up player during their try (6.4), otherwise the player whose turn it is. */
export function actingPlayerId(state: Pick<GameState, 'turnOrder' | 'turnIndex' | 'step'>): string {
	const step = state.step;
	return (step.name === 'name' || step.name === 'check') && step.actor ? step.actor : currentPlayerId(state);
}

/**
 * The free countries a player may pick (section 4): anywhere for their first
 * country (4.2), otherwise only countries next to one they own (4.3, 4.4).
 * With free placement on (section 10), or Passport played this turn (6.4), any free country.
 */
export function claimableCountries(
	state: Pick<GameState, 'owners' | 'settings'> & Partial<Pick<GameState, 'turnEffects' | 'turnOrder' | 'turnIndex'>>,
	playerId: string,
	map: MapData,
): string[] {
	const isFree = (code: string) => !(code in state.owners);
	const mine = countriesOf(state, playerId);
	const passport = !!state.turnEffects?.anywhere && !!state.turnOrder && state.turnOrder[state.turnIndex ?? 0] === playerId;
	if (state.settings.freePlacement || passport || mine.length === 0) return map.codes.filter(isFree);
	const out = new Set<string>();
	for (const code of mine) for (const n of map.neighbours[code] ?? []) if (isFree(n)) out.add(n);
	return [...out];
}

/** 4.7: the size of a player's largest group of connected countries. */
export function largestChain(owned: readonly string[], map: MapData): number {
	const mine = new Set(owned);
	const seen = new Set<string>();
	let best = 0;
	for (const start of mine) {
		if (seen.has(start)) continue;
		let size = 0;
		const queue = [start];
		seen.add(start);
		while (queue.length > 0) {
			const code = queue.pop()!;
			size++;
			for (const n of map.neighbours[code] ?? []) {
				if (mine.has(n) && !seen.has(n)) {
					seen.add(n);
					queue.push(n);
				}
			}
		}
		best = Math.max(best, size);
	}
	return best;
}

/**
 * 5.3 Empire Score: 1 point per country (2 for starred ones), plus a bonus for
 * each whole continent. Stars and continents are empty until the owner provides them.
 */
export function empireScore(
	owned: readonly string[],
	starred: readonly string[] = STARRED_COUNTRIES,
	continentOf: Readonly<Record<string, Continent>> = CONTINENT_OF,
): number {
	const stars = new Set(starred);
	let score = owned.reduce((sum, code) => sum + (stars.has(code) ? CONFIG.starredPoints : 1), 0);
	const mine = new Set(owned);
	for (const continent of Object.keys(CONFIG.continentBonus) as Continent[]) {
		const members = Object.keys(continentOf).filter((code) => continentOf[code] === continent);
		if (members.length > 0 && members.every((code) => mine.has(code))) score += CONFIG.continentBonus[continent];
	}
	return score;
}

/** 5.3–5.5: standings, best first; the winners are everyone tied at the top on score and then chain. */
export function computeResult(state: GameState, map: MapData): GameResult {
	const standings = state.players.map((p): Standing => {
		const owned = countriesOf(state, p.id);
		return { player: p.id, score: empireScore(owned), countries: owned.length, chain: largestChain(owned, map) };
	});
	standings.sort((a, b) => b.score - a.score || b.chain - a.chain);
	const top = standings[0];
	const winners = standings.filter((s) => s.score === top.score && s.chain === top.chain).map((s) => s.player);
	return { winners, standings };
}

/** 7.1: attacks are allowed once every player has had 4 turns. */
export function peaceIsOver(state: GameState): boolean {
	return state.players.every((p) => p.turnsTaken >= CONFIG.peaceTurnsPerPlayer);
}

/**
 * Makes names comparable (2.4): "Lionel  Messi", "lionel messi" and "Lionél Messi."
 * are the same person. Accents, capitals, punctuation and extra spaces are ignored.
 */
export function normalizeName(name: string): string {
	return name
		.normalize('NFKD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, ' ')
		.trim();
}

/** Seconds left to name a person (2.1 step 4), or null outside the naming step. */
export function answerSecondsLeft(state: Pick<GameState, 'step'>, now: number): number | null {
	if (state.step.name !== 'name') return null;
	const left = state.step.paused ? state.step.paused.remainingMs : state.step.deadline - now;
	return Math.max(0, Math.ceil(left / 1000));
}

/** Milliseconds left on the game clock (never below 0). */
export const clockLeft = (state: Pick<GameState, 'endsAt'>, now: number): number => Math.max(0, state.endsAt - now);

// ---------------------------------------------------------------------------
// The deck (1.4)
// ---------------------------------------------------------------------------

/** Draws one card: each category 18%, a wildcard 10%. With Friends & Family off, those are drawn again. */
export function drawCard(settings: Settings, rng: () => number): Card {
	for (;;) {
		const r = rng();
		if (r < CONFIG.wildcardChance) {
			const wildcard = WILDCARDS[Math.min(WILDCARDS.length - 1, Math.floor(rng() * WILDCARDS.length))];
			return { kind: 'wildcard', wildcard };
		}
		const index = Math.min(CATEGORIES.length - 1, Math.floor((r - CONFIG.wildcardChance) / CONFIG.categoryChance));
		const category = CATEGORIES[index];
		if (category === 'friends-family' && !settings.friendsFamily) continue;
		return { kind: 'category', category };
	}
}

// ---------------------------------------------------------------------------
// Time
// ---------------------------------------------------------------------------

/**
 * Moves the clock forward to ctx.now: the time limit (5.4: the turn being
 * played is finished, then the game ends) and the answer timer (2.1 step 6:
 * time runs out, you get nothing). Every action calls this first; the page
 * also calls it every second.
 */
export function tick(state: GameState, ctx: Ctx): GameState {
	if (state.step.name === 'over') return state;
	let next = state;
	if (!next.timeUp && ctx.now >= next.endsAt) {
		next = { ...next, timeUp: true, log: [...next.log, { type: 'time-up', at: next.endsAt }] };
	}
	// A paused answer timer starts again by itself if the pause goes on too long (a lost server search).
	if (next.step.name === 'name' && next.step.paused && ctx.now >= next.step.paused.resumeBy) {
		next = resumeAt(next, next.step.paused.resumeBy);
	}
	if (next.step.name === 'name' && !next.step.paused && ctx.now >= next.step.deadline) {
		const { country, category, actor } = next.step;
		const player = actor ?? currentPlayerId(next);
		next = {
			...next,
			lastFailed: { country, player },
			log: [...next.log, { type: 'failed', player, country, reason: 'time', at: next.step.deadline }],
		};
		next = afterFailedClaim(next, player, country, category, !!actor, ctx);
	}
	// The Back-Up pause is over: the turn carries on.
	if (next.step.name === 'backup' && ctx.now >= next.step.deadline) next = continueTurn(next, ctx);
	return next;
}

/** Finishes the current turn (2.1 step 7): the next player's turn, or the end of the game if time is up. */
function endTurn(state: GameState, ctx: Ctx): GameState {
	const id = currentPlayerId(state);
	const players = state.players.map((p) => (p.id === id ? { ...p, turnsTaken: p.turnsTaken + 1 } : p));
	let next: GameState = { ...state, players, turnEffects: { ...NEW_TURN } };
	if (next.timeUp) {
		const result = computeResult(next, ctx.map);
		return {
			...next,
			step: { name: 'over' },
			result,
			log: [...next.log, { type: 'game-over', winners: result.winners, at: ctx.now }],
		};
	}
	const turnIndex = (next.turnIndex + 1) % next.turnOrder.length;
	next = {
		...next,
		turnIndex,
		turn: next.turn + 1,
		step: { name: 'draw' },
		log: [...next.log, { type: 'turn', player: next.turnOrder[turnIndex], at: ctx.now }],
	};
	return next;
}

/** One of this turn's claims is used up (a claim that failed or succeeded, or a boxed-in draw). */
const useClaim = (state: GameState): GameState => ({
	...state,
	turnEffects: { ...state.turnEffects, claimsLeft: state.turnEffects.claimsLeft - 1 },
});

/** After a claim: draw again if a claim is left (Double Trouble), otherwise the turn ends. */
function continueTurn(state: GameState, ctx: Ctx): GameState {
	return state.turnEffects.claimsLeft > 0 ? { ...state, step: { name: 'draw' } } : endTurn(state, ctx);
}

/** A successful claim. A Back-Up try doesn't use up the turn player's claims. */
function afterClaimed(state: GameState, byBackUp: boolean, ctx: Ctx): GameState {
	return continueTurn(byBackUp ? state : useClaim(state), ctx);
}

/**
 * A failed claim: the short Back-Up pause (6.4), shown after every failed claim
 * so it doesn't give away who holds Back-Up. Then the turn carries on.
 */
function afterFailedClaim(state: GameState, player: string, country: string, category: Category, byBackUp: boolean, ctx: Ctx): GameState {
	const next = byBackUp ? state : useClaim(state);
	return { ...next, step: { name: 'backup', category, country, failedBy: player, deadline: ctx.now + CONFIG.backUpSeconds * 1000 } };
}

/** Common checks for an action by `playerId` in step `step`. Returns the ticked state and an error, if any. */
function begin(state: GameState, playerId: string, step: Step['name'], ctx: Ctx): Outcome {
	const ticked = tick(state, ctx);
	if (ticked.step.name === 'over') return fail(ticked, 'game-over', 'The game is over.');
	// Naming and the check belong to whoever is answering (a Back-Up try: not the turn player).
	const actor = step === 'name' || step === 'check' ? actingPlayerId(ticked) : currentPlayerId(ticked);
	if (playerId !== actor) return fail(ticked, 'not-your-turn', 'It isn’t your turn.');
	if (ticked.step.name !== step) return fail(ticked, 'wrong-step', `You can’t do that now (step: ${ticked.step.name}).`);
	return { state: ticked };
}

// ---------------------------------------------------------------------------
// Turn actions (2.1)
// ---------------------------------------------------------------------------

/**
 * Step 2: draw a card. A wildcard goes to your hand and ends your turn (2.2);
 * with Passport or Double Trouble played, you draw again instead (owner's
 * decision). A category card moves on to picking a country, unless you have
 * none to pick (boxed in, 4.8): then that claim passes.
 */
export function draw(state: GameState, playerId: string, ctx: Ctx): Outcome {
	const start = begin(state, playerId, 'draw', ctx);
	if (start.error) return start;
	let next = start.state;
	const card = drawCard(next.settings, ctx.rng);
	next = { ...next, log: [...next.log, { type: 'drew', player: playerId, card, at: ctx.now }] };

	if (card.kind === 'wildcard') {
		const players = next.players.map((p) => (p.id === playerId ? { ...p, hand: [...p.hand, card.wildcard] } : p));
		next = { ...next, players };
		if (next.turnEffects.played === 'passport' || next.turnEffects.played === 'double-trouble') return { state: next };
		return { state: endTurn(next, ctx) };
	}
	if (claimableCountries(next, playerId, ctx.map).length === 0) {
		next = { ...next, log: [...next.log, { type: 'boxed-in', player: playerId, at: ctx.now }] };
		return { state: continueTurn(useClaim(next), ctx) };
	}
	return { state: { ...next, step: { name: 'pick', category: card.category } } };
}

/** Step 3: pick a free country you're allowed to claim (section 4). Starts the answer timer. */
export function pick(state: GameState, playerId: string, country: string, ctx: Ctx): Outcome {
	const start = begin(state, playerId, 'pick', ctx);
	if (start.error) return start;
	const next = start.state;
	if (next.step.name !== 'pick') return start;
	if (!claimableCountries(next, playerId, ctx.map).includes(country)) {
		const why =
			country in next.owners
				? 'That country is already taken.'
				: ctx.map.codes.includes(country)
					? 'You can only pick a country next to one you own.'
					: 'That isn’t a country on the map.';
		return fail(next, 'country-not-allowed', why);
	}
	return {
		state: {
			...next,
			lastFailed: null,
			step: { name: 'name', category: next.step.category, country, deadline: ctx.now + next.settings.answerSeconds * 1000 },
			log: [...next.log, { type: 'picked', player: playerId, country, at: ctx.now }],
		},
	};
}

/**
 * Step 4: name a person. A name that's already been used is refused with a
 * warning, and you can try another while you have time left (2.4). Otherwise
 * the answer goes to the check (step 5) and the timer stops.
 *
 * `personId`: who the name means, when known (online: the Wikidata ID, e.g.
 * "Q615"). Then "once per game" goes by that, so "Messi" and "Lionel Messi" are
 * the same person. Without it (hot-seat, Friends & Family), by the written name.
 */
export function submitName(state: GameState, playerId: string, person: string, ctx: Ctx, personId?: string): Outcome {
	const start = begin(state, playerId, 'name', ctx);
	if (start.error) return start;
	const next = start.state;
	if (next.step.name !== 'name') return start;
	const key = personKey(person, personId);
	if (!normalizeName(person)) return fail(next, 'name-empty', 'Type a name first.');
	const used = next.usedNames[key];
	if (used) {
		const by = getPlayer(next, used.player).name;
		return fail(next, 'name-used', `${used.person} has already been named by ${by}. Try someone else.`);
	}
	return {
		state: {
			...next,
			step: {
				name: 'check',
				category: next.step.category,
				country: next.step.country,
				person: person.trim(),
				...(personId ? { personId } : {}),
				...(next.step.actor ? { actor: next.step.actor } : {}),
			},
		},
	};
}

/** What "the same person" means for 2.4: their ID when known, otherwise the tidied-up name. */
export function personKey(person: string, personId?: string): string {
	return personId ? `id:${personId}` : normalizeName(person);
}

/**
 * Steps 5 and 6: the answer check (hot-seat: Accept / Reject; online: Wikidata or a vote).
 * Accepted: the country is yours and the name goes in your names box.
 * Rejected: you get nothing and the country stays free; the Back-Up pause follows.
 */
export function resolveCheck(state: GameState, playerId: string, accepted: boolean, ctx: Ctx): Outcome {
	// The check isn't timed by the answer timer, but the game clock still runs.
	const start = begin(state, playerId, 'check', ctx);
	if (start.error) return start;
	let next = start.state;
	if (next.step.name !== 'check') return start;
	const { country, person, category, personId, actor } = next.step;

	if (accepted) {
		const players = next.players.map((p) => (p.id === playerId ? { ...p, names: [...p.names, person] } : p));
		next = {
			...next,
			players,
			owners: { ...next.owners, [country]: playerId },
			usedNames: { ...next.usedNames, [personKey(person, personId)]: { player: playerId, person } },
			log: [...next.log, { type: 'claimed', player: playerId, country, person, category, at: ctx.now }],
		};
		return { state: afterClaimed(next, !!actor, ctx) };
	}
	next = {
		...next,
		lastFailed: { country, player: playerId },
		log: [...next.log, { type: 'failed', player: playerId, country, reason: 'rejected', person, at: ctx.now }],
	};
	return { state: afterFailedClaim(next, playerId, country, category, !!actor, ctx) };
}

/**
 * Ends the current player's turn with no claim: used by online rooms when the
 * player is disconnected (not in the rulebook; the owner's choice). Counts as a
 * turn. A country they had picked stays free. Not allowed while an answer is
 * being checked, during the Back-Up pause, or during someone's Back-Up try.
 */
export function passTurn(state: GameState, playerId: string, ctx: Ctx): Outcome {
	const ticked = tick(state, ctx);
	if (ticked.step.name === 'over') return fail(ticked, 'game-over', 'The game is over.');
	if (playerId !== currentPlayerId(ticked)) return fail(ticked, 'not-your-turn', 'It isn’t their turn.');
	if (ticked.step.name === 'check' || ticked.step.name === 'backup' || (ticked.step.name === 'name' && ticked.step.actor)) {
		return fail(ticked, 'wrong-step', 'Not now.');
	}
	let next = ticked;
	if (next.step.name === 'name') next = { ...next, lastFailed: { country: next.step.country, player: playerId } };
	next = { ...next, log: [...next.log, { type: 'passed', player: playerId, at: ctx.now }] };
	return { state: endTurn(next, ctx) };
}

// ---------------------------------------------------------------------------
// Pausing the answer timer (online: while the server searches for people)
// ---------------------------------------------------------------------------

function resumeAt(state: GameState, at: number): GameState {
	if (state.step.name !== 'name' || !state.step.paused) return state;
	const { paused, ...step } = state.step;
	return { ...state, step: { ...step, deadline: at + paused.remainingMs } };
}

/**
 * Pauses the answer timer, so a slow search never eats the player's time. It
 * starts again with resumeAnswer, or by itself after `maxMs` (if the search is lost).
 */
export function pauseAnswer(state: GameState, ctx: Ctx, maxMs = CONFIG.searchPauseMaxSeconds * 1000): GameState {
	const next = tick(state, ctx);
	if (next.step.name !== 'name' || next.step.paused) return next;
	return {
		...next,
		step: { ...next.step, paused: { remainingMs: Math.max(0, next.step.deadline - ctx.now), resumeBy: ctx.now + maxMs } },
	};
}

/** Starts the answer timer again with the time that was left. */
export function resumeAnswer(state: GameState, ctx: Ctx): GameState {
	return tick(resumeAt(state, ctx.now), ctx);
}

// ---------------------------------------------------------------------------
// Wildcards (section 6). Phase 6a: KnowItAll, Passport, Double Trouble, Back-Up.
// ---------------------------------------------------------------------------

/** The wildcards that can be played so far. The others come in later phases. */
export const PLAYABLE_WILDCARDS: readonly WildcardId[] = ['knowitall', 'passport', 'double-trouble', 'back-up'];

type WildcardView = Pick<GameState, 'step' | 'turnOrder' | 'turnIndex' | 'turnEffects' | 'owners' | 'settings'> & {
	players: { id: string; hand: WildcardId[] | null }[];
};

/**
 * Can `playerId` play this wildcard right now (6.1–6.4)? Null if yes, otherwise
 * why not. The server checks every play with this; the page uses it to show the Play button.
 */
export function canPlayWildcard(state: WildcardView, playerId: string, wildcard: WildcardId, map: MapData, now: number): string | null {
	if (state.step.name === 'over') return 'The game is over.';
	const hand = state.players.find((p) => p.id === playerId)?.hand;
	if (!hand?.includes(wildcard)) return 'You don’t have that wildcard.';
	if (!PLAYABLE_WILDCARDS.includes(wildcard)) return 'This wildcard can’t be played yet: it comes in a later phase.';

	// Back-Up (Anytime): right after another player fails to claim a country.
	if (wildcard === 'back-up') {
		const step = state.step;
		if (step.name !== 'backup' || now >= step.deadline) return 'Play Back-Up right after another player fails to claim a country.';
		if (step.failedBy === playerId) return 'Back-Up is for when another player fails, not you.';
		if (step.country in state.owners) return 'That country isn’t free any more.';
		return null;
	}

	// "Changes your turn": at the start of your own turn, before you draw, one wildcard per turn (6.1).
	if (currentPlayerId(state) !== playerId) return 'Play it at the start of your own turn.';
	if (state.step.name !== 'draw') return 'Play it at the start of your turn, before you draw.';
	if (state.turnEffects.played) return 'You’ve already played a wildcard this turn.';
	if (wildcard === 'passport') {
		if (map.codes.every((code) => code in state.owners)) return 'There are no free countries left.';
		return null;
	}
	// KnowItAll and Double Trouble still claim the usual way: you need a country to claim.
	if (claimableCountries(state, playerId, map).length === 0) return 'You have no free country to claim next to your empire.';
	return null;
}

/**
 * Plays a wildcard (6.1–6.4). It's shown to everyone and then discarded (6.3).
 * - KnowItAll: don't draw; choose any category (then chooseCategory).
 * - Passport: draw as usual, then claim a free country anywhere.
 * - Double Trouble: draw and claim twice this turn, one after the other.
 * - Back-Up: one try at the country another player just failed, same category,
 *   even if it isn't next to your countries.
 */
export function playWildcard(state: GameState, playerId: string, wildcard: WildcardId, ctx: Ctx): Outcome {
	const next = tick(state, ctx);
	const problem = canPlayWildcard(next, playerId, wildcard, ctx.map, ctx.now);
	if (problem) {
		return fail(next, PLAYABLE_WILDCARDS.includes(wildcard) ? 'cannot-play' : 'not-implemented', problem);
	}
	const players = next.players.map((p) => {
		if (p.id !== playerId) return p;
		const i = p.hand.indexOf(wildcard);
		return { ...p, hand: [...p.hand.slice(0, i), ...p.hand.slice(i + 1)] };
	});
	const played: GameState = { ...next, players, log: [...next.log, { type: 'played', player: playerId, wildcard, at: ctx.now }] };

	switch (wildcard) {
		case 'back-up': {
			if (played.step.name !== 'backup') return fail(next, 'cannot-play', 'Too late.');
			const { category, country } = played.step;
			return {
				state: {
					...played,
					step: { name: 'name', category, country, deadline: ctx.now + played.settings.answerSeconds * 1000, actor: playerId },
				},
			};
		}
		case 'knowitall':
			return { state: { ...played, turnEffects: { ...played.turnEffects, played: wildcard }, step: { name: 'choose' } } };
		case 'passport':
			return { state: { ...played, turnEffects: { ...played.turnEffects, played: wildcard, anywhere: true } } };
		case 'double-trouble':
			return { state: { ...played, turnEffects: { ...played.turnEffects, played: wildcard, claimsLeft: 2 } } };
		default:
			return fail(next, 'not-implemented', 'This wildcard comes in a later phase.');
	}
}

/** KnowItAll: the category you choose instead of drawing (any of the five; Friends & Family only if it's on). */
export function chooseCategory(state: GameState, playerId: string, category: Category, ctx: Ctx): Outcome {
	const start = begin(state, playerId, 'choose', ctx);
	if (start.error) return start;
	const next = start.state;
	if (!(CATEGORIES as readonly string[]).includes(category)) return fail(next, 'wrong-step', 'Choose one of the five categories.');
	if (category === 'friends-family' && !next.settings.friendsFamily) {
		return fail(next, 'wrong-step', 'Friends & Family is switched off in this room.');
	}
	return {
		state: {
			...next,
			step: { name: 'pick', category },
			log: [...next.log, { type: 'chose', player: playerId, category, at: ctx.now }],
		},
	};
}

// ---------------------------------------------------------------------------
// Stubs for later phases. They exist so the types are settled; they refuse for now.
// ---------------------------------------------------------------------------

/** 7 and 9.4: attack another player's country (Phase 7). Refused during the peace period (7.1). */
export function attack(state: GameState, playerId: string, target: string, ctx: Ctx): Outcome {
	const start = begin(state, playerId, 'draw', ctx);
	if (start.error) return start;
	if (!peaceIsOver(start.state)) {
		return fail(start.state, 'peace-period', `No attacks until every player has had ${CONFIG.peaceTurnsPerPlayer} turns.`);
	}
	void target;
	return fail(start.state, 'not-implemented', 'Attacks come in a later phase.');
}

/** 9.4–9.6: buy something in the shop with Fame (Phase 7). */
export type ShopItem =
	| { kind: 'upgrade'; upgrade: 'veterans' | 'scouts' | 'blitzkrieg' | 'navy' }
	| { kind: 'defence'; country: string; defence: 'wall' | 'fort' | 'castle' | 'reinforcements' }
	| { kind: 'wildcard' }
	| { kind: 're-roll' }
	| { kind: 'extra-time' };

export function buy(state: GameState, playerId: string, item: ShopItem, ctx: Ctx): Outcome {
	void playerId;
	void item;
	return fail(tick(state, ctx), 'not-implemented', 'Fame and the shop come in a later phase.');
}

/** 8: offer another player an alliance (Phase 7; normally through the Alliance wildcard). */
export function offerAlliance(state: GameState, playerId: string, to: string, ctx: Ctx): Outcome {
	void playerId;
	void to;
	return fail(tick(state, ctx), 'not-implemented', 'Alliances come in a later phase.');
}
