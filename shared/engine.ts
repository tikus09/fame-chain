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
//   - 5.3: the starred countries and continents come from countries.json (see config).
//   - Phase 7a (section 9 and 4.8): Fame is collected when a turn starts. Passage goes
//          "through the neighbour's block" for 2 of your turns (each accepted offer adds 2);
//          offers only when boxed in, before drawing, at most 3 per turn, 20 s to answer.
//          Re-roll once per turn (always a different category); Extra time once per answer.
//          Embargo: the target skips their next Fame collection. Test mode: no peace period.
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
	/** Test mode: every player starts with one of each wildcard (for trying cards out). */
	testMode?: boolean;
	/** 7.6 and section 10: attacks are a Duel (default) or a Blitz. */
	attackStyle?: AttackStyle;
}

export const ATTACK_STYLES = ['duel', 'blitz'] as const;
export type AttackStyle = (typeof ATTACK_STYLES)[number];

export const DEFAULT_SETTINGS: Settings = {
	mode: 'slow',
	timeLimitMinutes: CONFIG.timeLimitMinutes,
	answerSeconds: CONFIG.answerSeconds,
	friendsFamily: true,
	freePlacement: false,
	attackStyle: 'duel',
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
	/** Fame (section 9): Slow-paced and Infinite only. */
	fame: number;
	/** 9.2: attacks won since this player's last turn (Phase 7b). */
	attacksWon?: number;
	/** 9.2: defences won since this player's last turn (Phase 7b). */
	defencesWon?: number;
	/** Embargo (6.4): no Fame at this player's next collection. */
	embargoed?: boolean;
	/** 9.7: this player lost all their countries: extra Fame on their next turn. */
	lostAll?: boolean;
	/** 9.3: the army upgrades they own. */
	upgrades?: UpgradeId[];
}

export type Card = { kind: 'category'; category: Category } | { kind: 'wildcard'; wildcard: WildcardId };

/** The category an answer must fit: one of the five, or "any" (Revolution, Open Season: 6.4). */
export type AnswerCategory = Category | 'any';

/**
 * What an answer is for, which decides what happens with the result:
 * - claim: the turn player's normal claim (also KnowItAll, Passport, Double Trouble, a Sabotaged turn)
 * - backup: a Back-Up try (6.4)
 * - defend: Revolution, the owner keeping their country (15 s)
 * - revolt: Revolution, the player who played it claiming the freed country
 * - swap: Swap, the answer that makes the trade
 * - race: Open Season played on one screen: each player in turn
 * - duel: an answer in a duel (7.4); the actor is whoever's go it is
 * - blitz: one of the attacker's answers in a Blitz (7.6)
 */
export type AnswerPurpose = 'claim' | 'backup' | 'defend' | 'revolt' | 'swap' | 'race' | 'duel' | 'blitz';

/** Why an answer failed: rejected by the check, the time ran out, or the player gave up (duel). */
export type FailReason = 'rejected' | 'time' | 'passed';

/** Where the current turn is (2.1). */
export type Step =
	/** Step 1–2: play a wildcard (optional), then draw. */
	| { name: 'draw' }
	/** KnowItAll (6.4): choose any category instead of drawing. */
	| { name: 'choose' }
	/** Spy (6.4): the player who played it puts the next 3 cards in any order. Only they see them. */
	| { name: 'spy'; cards: Card[] }
	| { name: 'pick'; category: Category }
	| {
			name: 'name';
			category: AnswerCategory;
			country: string;
			deadline: number;
			/** Who is answering, if not the player whose turn it is (Back-Up, Revolution's owner, Open Season). */
			actor?: string;
			/** What the answer is for (default: claim). */
			purpose?: AnswerPurpose;
			/** Swap: the country of yours you give in the trade. */
			give?: string;
			/** Open Season on one screen: the players still to try after this one. */
			queue?: string[];
			/** 8.2 Tag in: the actor answers for their ally, this player (duel or Blitz). */
			for?: string;
			/** The answer timer is paused (online: while the server searches for people). */
			paused?: { remainingMs: number; resumeBy: number };
	  }
	/** Waiting for the answer check (section 3). */
	| {
			name: 'check';
			category: AnswerCategory;
			country: string;
			person: string;
			personId?: string;
			actor?: string;
			purpose?: AnswerPurpose;
			give?: string;
			queue?: string[];
			for?: string;
	  }
	/**
	 * A short pause after every failed claim (also when nobody holds Back-Up, so it
	 * doesn't give away who does): another player may play Back-Up (6.4).
	 */
	| { name: 'backup'; category: AnswerCategory; country: string; failedBy: string; deadline: number }
	/**
	 * Revolution or Swap targets a country: a short pause (also when the owner has
	 * no Shield, so it doesn't give away who does). The owner may play Shield (6.4).
	 */
	| { name: 'shield'; action: 'revolution' | 'swap' | 'attack'; by: string; owner: string; country: string; give?: string; deadline: number }
	/** 9.3 Scouts: the attacker picks the duel's category from these (by the deadline, or the first is used). */
	| { name: 'scout'; categories: Category[]; deadline: number }
	/** Open Season online (6.4): everyone races to name a person from this country, any category. */
	| { name: 'race'; country: string; deadline: number }
	/** Passage or Buy-out (4.8): the boxed-in player's offer waits for the neighbour to accept or refuse. */
	| { name: 'offer'; kind: DealKind; from: string; to: string; fame: number; country?: string; deadline: number }
	/** 8.1 Alliance: the offer waits for the other player to accept or refuse. Then the turn goes on (play normally). */
	| { name: 'alliance'; from: string; to: string; deadline: number }
	| { name: 'over' };

/** What the wildcard played this turn changes (6.2 "Changes your turn"). Reset every turn. */
export interface TurnEffects {
	/** The wildcard played at the start of this turn (6.1: one per turn). */
	played: WildcardId | null;
	/** Passport: claim a free country anywhere. */
	anywhere: boolean;
	/** Claims still to make this turn: 1, or 2 with Double Trouble. */
	claimsLeft: number;
	/** 9.6 Re-roll: already bought this turn (once per turn). */
	reRolled?: boolean;
	/** 9.6 Extra time: bought for the current (or coming) answer (once per answer). */
	extraTime?: boolean;
	/** 4.8: Passage and Buy-out offers made this turn (at most CONFIG.maxOffersPerTurn). */
	offers?: number;
	/** 7 and 9.4: attacks started this turn (an attack replaces the claim; Blitzkrieg allows 2). */
	attacks?: number;
}

export const NEW_TURN: TurnEffects = { played: null, anywhere: false, claimsLeft: 1, reRolled: false, extraTime: false, offers: 0, attacks: 0 };

/** 4.8: Passage (cross a neighbour's countries) or Buy-out (buy one of their countries). */
export type DealKind = 'passage' | 'buyout';

/** 9.3: army upgrades, each bought once and kept for the whole game. */
export const UPGRADES = ['veterans', 'scouts', 'blitzkrieg', 'navy'] as const;
export type UpgradeId = (typeof UPGRADES)[number];
/** 9.3: these three are bought in this order; Navy any time. */
export const UPGRADE_ORDER: readonly UpgradeId[] = ['veterans', 'scouts', 'blitzkrieg'];

/** 9.5: defences on one country; level 1, 2, 3. */
export const DEFENCES = ['wall', 'fort', 'castle'] as const;
export type DefenceId = (typeof DEFENCES)[number];
export const defenceLevel = (d: DefenceId): number => DEFENCES.indexOf(d) + 1;

/** 9.3–9.6: what the shop sells. Defences go on one of your countries; Reinforcements only during an attack on you. */
export const SHOP_ITEMS = ['wildcard', 're-roll', 'extra-time', ...UPGRADES, ...DEFENCES, 'reinforcements'] as const;
export type ShopItemId = (typeof SHOP_ITEMS)[number];

/** How an attack was started: Fame (9.4), the Attack, Navy or Betrayal wildcard, or 9.7's free attack. */
export type AttackVia = 'fame' | 'attack' | 'navy' | 'free' | 'betrayal';

/** 7.6 Blitz in progress: the categories done so far and the attacker's clock. */
export interface Blitz {
	/** The categories with an accepted answer. */
	done: Category[];
	/** The attacker's seconds before Veterans: 60, −10 per defence level, at least 20. */
	baseSeconds: number;
	/** All the attacker's seconds (with Veterans). */
	seconds: number;
	/** Time left on the attacker's clock, kept while an answer is checked (the clock stops then). */
	msLeft: number;
}

/** The attack in progress (7.4, 9.5): from the Shield pause to the end of the duel. */
export interface Attack {
	attacker: string;
	defender: string;
	country: string;
	via: AttackVia;
	/** Fame the attacker paid. */
	cost: number;
	/** The duel's category, once drawn. */
	category?: Category;
	/** The defender's skips left (9.5: the defence level, plus Reinforcements). */
	skips: number;
	/** Reinforcements bought for this duel (once per duel). */
	reinforced?: boolean;
	/** The duel so far, in order: a name, or a skip. `by`: the ally who tagged in and gave it (8.2). */
	names: { player: string; person?: string; skipped?: boolean; by?: string }[];
	/** Betrayal: extra seconds on every answer in this duel (both players). */
	bonusSeconds?: number;
	/** 8.2 Tag in: the players (attacker or defender) whose ally has tagged in already (once per duel). */
	tagged?: string[];
	/** 7.6: this attack is a Blitz instead of a duel. */
	blitz?: Blitz;
}

/** 4.8 Passage: `player` may cross `through`'s countries for `turnsLeft` more of their own turns (this one included). */
export interface Passage {
	player: string;
	through: string;
	turnsLeft: number;
}

export type GameEvent =
	| { type: 'turn'; player: string; at: number }
	| { type: 'drew'; player: string; card: Card; at: number }
	/** A wildcard was played: shown to everyone (2.6), with what it targets. */
	| { type: 'played'; player: string; wildcard: WildcardId; at: number; country?: string; give?: string; category?: Category; target?: string }
	/** Shield cancelled a Revolution or Swap on this country. */
	| { type: 'shielded'; player: string; country: string; action: 'revolution' | 'swap' | 'attack'; at: number }
	/** 7.3: an attack starts (Fame, the Attack or Navy wildcard, or 9.7's free attack). */
	| { type: 'attack'; player: string; defender: string; country: string; via: AttackVia; cost: number; at: number }
	/** 7.4: the duel's category (Scouts: the one the attacker picked). */
	| { type: 'duel-category'; player: string; country: string; category: Category; scouted?: boolean; at: number }
	/** 7.4: an accepted answer in the duel. */
	| { type: 'duel-named'; player: string; country: string; person: string; at: number }
	/** 9.5: the defender used a skip instead of losing. */
	| { type: 'duel-skip'; player: string; country: string; reason: FailReason; person?: string; at: number }
	/** 7.5: how the attack ended. `player` is the attacker. */
	| {
			type: 'attack-result';
			player: string;
			defender: string;
			country: string;
			winner: string;
			/** Who couldn't answer (and why). */
			loser: string;
			reason: FailReason;
			person?: string;
			/** Defender won: the Fame the attacker paid them. */
			reparations?: number;
			/** Attacker won: the defence level left on the country. */
			defences?: number;
			/** 7.6: it was a Blitz. */
			blitz?: boolean;
			at: number;
	  }
	/** Revolution: the owner named someone in time and keeps the country. */
	| { type: 'defended'; player: string; country: string; person: string; at: number }
	/** Revolution: the owner couldn't keep it; the country is free now. */
	| { type: 'revolted'; player: string; country: string; at: number }
	/** Swap: two countries changed hands. */
	| { type: 'swapped'; player: string; other: string; got: string; gave: string; person: string; at: number }
	/** Sabotage: this player's turn uses the chosen country and category. */
	| { type: 'sabotaged'; player: string; by: string; country: string; category: Category; at: number }
	/** Open Season: nobody won the country in time. */
	| { type: 'race-over'; country: string; at: number }
	/** KnowItAll: the category the player chose. */
	| { type: 'chose'; player: string; category: Category; at: number }
	| { type: 'boxed-in'; player: string; at: number }
	/** The turn passed without a claim because the player was away (online rooms). */
	| { type: 'passed'; player: string; at: number }
	| { type: 'picked'; player: string; country: string; at: number }
	| { type: 'claimed'; player: string; country: string; person: string; category: AnswerCategory; at: number }
	| { type: 'failed'; player: string; country: string; reason: FailReason; person?: string; at: number }
	| { type: 'time-up'; at: number }
	/** 9.2: Fame collected at the start of a turn (0 when embargoed). */
	| { type: 'fame'; player: string; amount: number; embargoed?: boolean; at: number }
	/** 9.6: bought in the shop. A bought wildcard is secret (2.6): only its owner sees which. */
	| { type: 'bought'; player: string; item: ShopItemId; cost: number; wildcard?: WildcardId; category?: Category; country?: string; at: number }
	/** 4.8: a Passage or Buy-out offer to a neighbour. */
	| { type: 'offered'; kind: DealKind; player: string; to: string; fame: number; country?: string; at: number }
	/** 4.8: the neighbour's answer (no answer in time counts as a refusal). */
	| { type: 'deal'; kind: DealKind; player: string; to: string; fame: number; country?: string; accepted: boolean; timedOut?: boolean; at: number }
	/** 8.1: the answer to an alliance offer (no answer in time counts as a refusal). `player` made the offer. */
	| { type: 'alliance'; player: string; to: string; accepted: boolean; timedOut?: boolean; at: number }
	/** 8.4: `player` ended their alliance with `other`, peacefully or by Betrayal. */
	| { type: 'alliance-ended'; player: string; other: string; betrayal?: boolean; at: number }
	/** 8.2: `player` tagged in to answer for their ally `for` in the duel for `country`. */
	| { type: 'tagged'; player: string; for: string; country: string; at: number }
	/** 7.6: the Blitz starts with this many seconds for the attacker. */
	| { type: 'blitz-start'; player: string; country: string; seconds: number; at: number }
	/** 7.6: an accepted Blitz answer (`by`: the ally who tagged in). */
	| { type: 'blitz-named'; player: string; country: string; category: Category; person: string; by?: string; at: number }
	/** 7.6: a rejected Blitz answer (the attacker may try again while time is left). */
	| { type: 'blitz-miss'; player: string; country: string; category: Category; person?: string; at: number }
	| { type: 'game-over'; winners: string[]; at: number };

export interface Standing {
	player: string;
	score: number;
	countries: number;
	chain: number;
	/** 5.3: how the score is made up (stars, continents). */
	breakdown?: ScoreBreakdown;
}

export interface GameResult {
	/** One winner, or several when they share the win (5.5). */
	winners: string[];
	/** Best first. */
	standings: Standing[];
	/** 8.3: allies who won together, with their combined chain. */
	alliances?: { players: [string, string]; chain: number }[];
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
	/** Turn order direction: 1, or -1 after Reverse (6.4). */
	direction: 1 | -1;
	/** The next cards, decided in advance (Spy, 6.4). Hidden from everyone. Empty: each draw is random. */
	upcoming: Card[];
	/** Fortress (6.4): protected country → its owner and how many of the owner's turns until it ends. */
	fortresses: Record<string, { owner: string; roundsLeft: number }>;
	/** 4.8: active Passages (Slow-paced and Infinite). */
	passages?: Passage[];
	/** Section 8: the alliances, each a pair of player ids (a player is in at most one). */
	alliances?: [string, string][];
	/** 9.5: defences, country → level (1 Wall, 2 Fort, 3 Castle). They belong to the country, whoever owns it. */
	defences?: Record<string, number>;
	/** 7: the attack in progress, or null. */
	attack?: Attack | null;
	/** Sabotage (6.4): the next turn of `target` uses this country and category. */
	sabotage: { by: string; target: string; country: string; category: Category } | null;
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
		log: state.log.map((e): GameEventView => {
			if ('player' in e && e.player === viewer) return e;
			if (e.type === 'drew' && e.card.kind === 'wildcard') return { ...e, card: { kind: 'wildcard', wildcard: null } };
			// A wildcard bought in the shop is secret too.
			if (e.type === 'bought' && e.wildcard) {
				const { wildcard: _, ...rest } = e;
				return rest;
			}
			return e;
		}),
		// The cards to come are secret (Spy): nobody is sent them, except the spy their 3 cards.
		upcoming: [],
		step: state.step.name === 'spy' && currentPlayerId(state) !== viewer ? { name: 'spy', cards: [] } : state.step,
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
	| 'cannot-buy'
	| 'cannot-offer'
	| 'cannot-attack'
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
	if (settings.testMode && !CONFIG.testModeAvailable) return 'Test mode isn’t available.';
	if (typeof settings.friendsFamily !== 'boolean' || typeof settings.freePlacement !== 'boolean') {
		return 'Invalid settings.';
	}
	if (settings.attackStyle !== undefined && !ATTACK_STYLES.includes(settings.attackStyle)) return 'The attack style must be Duel or Blitz.';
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

	const testMode = !!settings.testMode && CONFIG.testModeAvailable;
	const seated: Player[] = players.map((p, i) => ({
		id: `p${i + 1}`,
		name: names[i],
		colour: p.colour,
		// Test mode: everyone starts with one of each wildcard that can be played so far, and some Fame.
		hand: testMode ? PLAYABLE_WILDCARDS.filter((w) => fameOn(settings) || !FAME_WILDCARDS.includes(w)) : [],
		names: [],
		turnsTaken: 0,
		fame: testMode && fameOn(settings) ? CONFIG.testModeFame : 0,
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
			direction: 1,
			upcoming: [],
			fortresses: {},
			passages: [],
			alliances: [],
			sabotage: null,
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

/** Section 8: this player's ally, or null if they're not in an alliance. */
export function allyOf(state: Partial<Pick<GameState, 'alliances'>>, playerId: string): string | null {
	const pair = (state.alliances ?? []).find((p) => p.includes(playerId));
	return pair ? (pair[0] === playerId ? pair[1] : pair[0]) : null;
}

/** 8.2: your countries and your ally's, which count as connected (for claiming, attacking and the shared chain). */
export function withAllyCountries(state: Pick<GameState, 'owners'> & Partial<Pick<GameState, 'alliances'>>, playerId: string): string[] {
	const ally = allyOf(state, playerId);
	return Object.keys(state.owners).filter((code) => state.owners[code] === playerId || (ally !== null && state.owners[code] === ally));
}

/** 8.3: the allies' combined chain: their largest group of connected countries, counting both empires. */
export function alliedChain(state: Pick<GameState, 'owners'>, pair: readonly [string, string], map: MapData): number {
	return largestChain(
		Object.keys(state.owners).filter((code) => pair.includes(state.owners[code])),
		map,
	);
}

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
	state: Pick<GameState, 'owners' | 'settings'> & Partial<Pick<GameState, 'turnEffects' | 'turnOrder' | 'turnIndex' | 'passages' | 'alliances'>>,
	playerId: string,
	map: MapData,
): string[] {
	const isFree = (code: string) => !(code in state.owners);
	const mine = countriesOf(state, playerId);
	const passport = !!state.turnEffects?.anywhere && !!state.turnOrder && state.turnOrder[state.turnIndex ?? 0] === playerId;
	if (state.settings.freePlacement || passport || mine.length === 0) return map.codes.filter(isFree);
	// 8.2: your ally's countries count as connected to yours: you may claim next to them too.
	const base = withAllyCountries(state, playerId);
	// 4.8 Passage: the countries of a neighbour you have a Passage through, connected
	// to yours, count as yours for "next to" (the owner's decision: through their block).
	const through = new Set((state.passages ?? []).filter((p) => p.player === playerId && p.turnsLeft > 0).map((p) => p.through));
	const reach = new Set(base);
	if (through.size > 0) {
		const queue = [...base];
		while (queue.length > 0) {
			const code = queue.pop()!;
			for (const n of map.neighbours[code] ?? []) {
				if (!reach.has(n) && through.has(state.owners[n])) {
					reach.add(n);
					queue.push(n);
				}
			}
		}
	}
	const out = new Set<string>();
	for (const code of reach) for (const n of map.neighbours[code] ?? []) if (isFree(n)) out.add(n);
	return [...out];
}

/**
 * 4.8 Boxed in: you own countries, but none of the countries next to yours is free
 * (Passages don't count: you can still buy more turns). Never with free placement.
 */
export function isBoxedIn(state: Pick<GameState, 'owners' | 'settings'> & Partial<Pick<GameState, 'alliances'>>, playerId: string, map: MapData): boolean {
	if (state.settings.freePlacement) return false;
	const mine = countriesOf(state, playerId);
	return mine.length > 0 && claimableCountries({ owners: state.owners, settings: state.settings, alliances: state.alliances }, playerId, map).length === 0;
}

/**
 * 4.8: the players blocking you (owning a country next to yours), with their countries that touch yours (for Buy-out).
 * 8.2: your ally's countries count as yours here, and your ally never blocks you.
 */
export function blockingNeighbours(
	state: Pick<GameState, 'owners'> & Partial<Pick<GameState, 'alliances'>>,
	playerId: string,
	map: MapData,
): { player: string; countries: string[] }[] {
	const touching = new Map<string, Set<string>>();
	const ally = allyOf(state, playerId);
	for (const code of withAllyCountries(state, playerId)) {
		for (const n of map.neighbours[code] ?? []) {
			const owner = state.owners[n];
			if (owner && owner !== playerId && owner !== ally) {
				if (!touching.has(owner)) touching.set(owner, new Set());
				touching.get(owner)!.add(n);
			}
		}
	}
	return [...touching].map(([player, countries]) => ({ player, countries: [...countries].sort() }));
}

/** Section 9: Fame and the shop are only in Slow-paced and Infinite. */
export const fameOn = (settings: Pick<Settings, 'mode'>): boolean => CONFIG.fameModes.includes(settings.mode);

/** 5.3 and 9.2: the bonus for each whole continent owned (none until the owner provides the continents). */
export function continentBonus(owned: readonly string[], continentOf: Readonly<Record<string, Continent>> = CONTINENT_OF): number {
	const mine = new Set(owned);
	let bonus = 0;
	for (const continent of Object.keys(CONFIG.continentBonus) as Continent[]) {
		const members = Object.keys(continentOf).filter((code) => continentOf[code] === continent);
		if (members.length > 0 && members.every((code) => mine.has(code))) bonus += CONFIG.continentBonus[continent];
	}
	return bonus;
}

/** 9.2 and 9.7: what a player would collect at the start of their turn, line by line. */
export interface FameIncome {
	countries: number;
	chain: number;
	continents: number;
	attacks: number;
	defences: number;
	/** 9.7: they lost all their countries. */
	lostAll: number;
	total: number;
	/** Embargo: they get nothing this time. */
	embargoed: boolean;
}

export function fameIncome(
	state: Pick<GameState, 'owners'> & { players: Pick<Player, 'id' | 'attacksWon' | 'defencesWon' | 'embargoed' | 'lostAll'>[] },
	playerId: string,
	map: MapData,
): FameIncome {
	const p = state.players.find((x) => x.id === playerId);
	const owned = countriesOf(state, playerId);
	const rates = CONFIG.fameIncome;
	const lines = {
		countries: owned.length * rates.perCountry,
		chain: largestChain(owned, map) * rates.perChainCountry,
		continents: continentBonus(owned),
		attacks: (p?.attacksWon ?? 0) * rates.perAttackWon,
		defences: (p?.defencesWon ?? 0) * rates.perDefenceWon,
		lostAll: p?.lostAll ? CONFIG.lostAllFame : 0,
	};
	const sum = Object.values(lines).reduce((a, b) => a + b, 0);
	const embargoed = !!p?.embargoed;
	return { ...lines, total: embargoed ? 0 : sum, embargoed };
}

/** 9.2: the player whose turn starts collects their Fame (Embargo: nothing this time). */
function collectFame(state: GameState, playerId: string, ctx: Ctx): GameState {
	if (!fameOn(state.settings)) return state;
	const income = fameIncome(state, playerId, ctx.map);
	const players = state.players.map((p) =>
		p.id === playerId ? { ...p, fame: p.fame + income.total, attacksWon: 0, defencesWon: 0, embargoed: false, lostAll: false } : p,
	);
	const log =
		income.total > 0 || income.embargoed
			? [...state.log, { type: 'fame' as const, player: playerId, amount: income.total, ...(income.embargoed ? { embargoed: true } : {}), at: ctx.now }]
			: state.log;
	return { ...state, players, log };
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
	return scoreBreakdown(owned, starred, continentOf).total;
}

/** 5.3: how an Empire Score is made up, for the game-over screen. */
export interface ScoreBreakdown {
	/** Countries owned (each worth 1, or 2 if starred). */
	countries: number;
	/** How many of them are starred. */
	starred: number;
	/** Points from countries: countries + 1 extra per starred one. */
	countryPoints: number;
	/** The whole continents owned, with their bonus. */
	continents: { continent: Continent; bonus: number }[];
	total: number;
}

export function scoreBreakdown(
	owned: readonly string[],
	starred: readonly string[] = STARRED_COUNTRIES,
	continentOf: Readonly<Record<string, Continent>> = CONTINENT_OF,
): ScoreBreakdown {
	const stars = new Set(starred);
	const starredOwned = owned.filter((code) => stars.has(code)).length;
	const countryPoints = owned.length - starredOwned + starredOwned * CONFIG.starredPoints;
	const mine = new Set(owned);
	const continents: ScoreBreakdown['continents'] = [];
	for (const continent of Object.keys(CONFIG.continentBonus) as Continent[]) {
		const members = Object.keys(continentOf).filter((code) => continentOf[code] === continent);
		if (members.length > 0 && members.every((code) => mine.has(code))) continents.push({ continent, bonus: CONFIG.continentBonus[continent] });
	}
	const total = countryPoints + continents.reduce((sum, c) => sum + c.bonus, 0);
	return { countries: owned.length, starred: starredOwned, countryPoints, continents, total };
}

/** 5.3–5.5: standings, best first; the winners are everyone tied at the top on score and then chain. */
export function computeResult(state: GameState, map: MapData): GameResult {
	const standings = state.players.map((p): Standing => {
		const owned = countriesOf(state, p.id);
		const breakdown = scoreBreakdown(owned);
		return { player: p.id, score: breakdown.total, countries: owned.length, chain: largestChain(owned, map), breakdown };
	});
	standings.sort((a, b) => b.score - a.score || b.chain - a.chain);
	// 8.3 and 5.6 (owner's decision: checked when the time runs out): allies whose empires together
	// form a chain of 15 both win. If two alliances do, the longer combined chain wins (a tie: all of them).
	const allied = (state.alliances ?? [])
		.map((players) => ({ players, chain: alliedChain(state, players, map) }))
		.filter((a) => a.chain >= CONFIG.allianceWinChain);
	if (allied.length > 0) {
		const best = Math.max(...allied.map((a) => a.chain));
		const alliances = allied.filter((a) => a.chain === best);
		return { winners: alliances.flatMap((a) => a.players), standings, alliances };
	}
	const top = standings[0];
	const winners = standings.filter((s) => s.score === top.score && s.chain === top.chain).map((s) => s.player);
	return { winners, standings };
}

/** 7.1: attacks are allowed once every player has had 4 turns. Test mode has no peace period. */
export function peaceIsOver(state: Pick<GameState, 'settings'> & { players: Pick<Player, 'turnsTaken'>[] }): boolean {
	if (state.settings.testMode && CONFIG.testModeAvailable) return true;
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
	// Time's up for the answer: it counts as a failed answer.
	if (next.step.name === 'name' && !next.step.paused && ctx.now >= next.step.deadline) {
		next = answerOutcome(next, false, ctx, 'time');
	}
	// The Back-Up pause is over: the turn carries on.
	if (next.step.name === 'backup' && ctx.now >= next.step.deadline) next = continueTurn(next, ctx);
	// The Shield pause is over and nobody played Shield: Revolution or Swap goes ahead.
	if (next.step.name === 'shield' && ctx.now >= next.step.deadline) next = goAhead(next, ctx);
	// Open Season: nobody won the country in time.
	if (next.step.name === 'race' && ctx.now >= next.step.deadline) {
		next = endTurn({ ...next, log: [...next.log, { type: 'race-over', country: next.step.country, at: next.step.deadline }] }, ctx);
	}
	// Scouts: no category picked in time: the first one is used.
	if (next.step.name === 'scout' && ctx.now >= next.step.deadline) next = startDuel(next, next.step.categories[0], true, { ...ctx, now: next.step.deadline });
	// Passage or Buy-out: no answer in time counts as a refusal.
	if (next.step.name === 'offer' && ctx.now >= next.step.deadline) next = settleOffer(next, false, next.step.deadline, true);
	// Alliance: no answer in time counts as a refusal.
	if (next.step.name === 'alliance' && ctx.now >= next.step.deadline) next = settleAlliance(next, false, next.step.deadline, true);
	return next;
}

/** The player after the current one, in the current direction (Reverse, 6.4). */
export function nextPlayerId(state: Pick<GameState, 'turnOrder' | 'turnIndex' | 'direction'>): string {
	const n = state.turnOrder.length;
	return state.turnOrder[(state.turnIndex + state.direction + n) % n];
}

/** Finishes the current turn (2.1 step 7): the next player's turn, or the end of the game if time is up. */
function endTurn(state: GameState, ctx: Ctx): GameState {
	const id = currentPlayerId(state);
	const players = state.players.map((p) => (p.id === id ? { ...p, turnsTaken: p.turnsTaken + 1 } : p));
	// 4.8: a Passage lasts a number of its holder's turns.
	const passages = (state.passages ?? [])
		.map((p) => (p.player === id ? { ...p, turnsLeft: p.turnsLeft - 1 } : p))
		.filter((p) => p.turnsLeft > 0);
	let next: GameState = { ...state, players, passages, turnEffects: { ...NEW_TURN } };
	if (next.timeUp) {
		const result = computeResult(next, ctx.map);
		return {
			...next,
			step: { name: 'over' },
			result,
			log: [...next.log, { type: 'game-over', winners: result.winners, at: ctx.now }],
		};
	}
	const n = next.turnOrder.length;
	const turnIndex = (next.turnIndex + next.direction + n) % n;
	const nextId = next.turnOrder[turnIndex];
	// Fortress: at the start of its owner's turn a fortress loses a round; at 0 it ends.
	const fortresses: GameState['fortresses'] = {};
	for (const [country, f] of Object.entries(next.fortresses)) {
		const roundsLeft = f.owner === nextId ? f.roundsLeft - 1 : f.roundsLeft;
		if (roundsLeft > 0) fortresses[country] = { ...f, roundsLeft };
	}
	next = {
		...next,
		turnIndex,
		turn: next.turn + 1,
		step: { name: 'draw' },
		fortresses,
		log: [...next.log, { type: 'turn', player: nextId, at: ctx.now }],
	};
	// 9.1 step 1: collect Fame.
	next = collectFame(next, nextId, ctx);
	// Sabotage: this turn uses the chosen country and category, if it's still a legal pick.
	const sabotage = next.sabotage;
	if (sabotage && sabotage.target === nextId) {
		next = { ...next, sabotage: null };
		if (claimableCountries(next, nextId, ctx.map).includes(sabotage.country)) {
			next = {
				...next,
				lastFailed: null,
				step: { name: 'name', category: sabotage.category, country: sabotage.country, deadline: ctx.now + next.settings.answerSeconds * 1000 },
				log: [...next.log, { type: 'sabotaged', player: nextId, by: sabotage.by, country: sabotage.country, category: sabotage.category, at: ctx.now }],
			};
		}
	}
	return next;
}

/** One of this turn's claims is used up (a claim that failed or succeeded, or a boxed-in draw). */
const useClaim = (state: GameState): GameState => ({
	...state,
	turnEffects: { ...state.turnEffects, claimsLeft: state.turnEffects.claimsLeft - 1 },
});

/** After a claim: draw again if a claim is left (Double Trouble), otherwise the turn ends. */
function continueTurn(state: GameState, ctx: Ctx): GameState {
	// Extra time (9.6) was for the answer just given; the next one needs its own.
	if (state.turnEffects.claimsLeft > 0) return { ...state, step: { name: 'draw' }, turnEffects: { ...state.turnEffects, extraTime: false } };
	return endTurn(state, ctx);
}

/** A successful claim. A Back-Up try doesn't use up the turn player's claims. */
function afterClaimed(state: GameState, byBackUp: boolean, ctx: Ctx): GameState {
	return continueTurn(byBackUp ? state : useClaim(state), ctx);
}

/**
 * A failed claim: the short Back-Up pause (6.4), shown after every failed claim
 * so it doesn't give away who holds Back-Up. Then the turn carries on.
 */
function afterFailedClaim(state: GameState, player: string, country: string, category: AnswerCategory, byBackUp: boolean, ctx: Ctx): GameState {
	const next = byBackUp ? state : useClaim(state);
	return { ...next, step: { name: 'backup', category, country, failedBy: player, deadline: ctx.now + CONFIG.backUpSeconds * 1000 } };
}

/** Draws the next card: from the cards Spy arranged, otherwise at random (1.4). */
function takeCard(state: GameState, rng: () => number): { state: GameState; card: Card } {
	if (state.upcoming.length > 0) return { state: { ...state, upcoming: state.upcoming.slice(1) }, card: state.upcoming[0] };
	return { state, card: drawCard(state.settings, rng) };
}

/**
 * Gives a country to a player (a fortress on it ends: it protected the old owner).
 * 9.7: a player who loses their last country is marked, for the extra Fame on their
 * next turn; gaining a country again clears it.
 */
function setOwner(state: GameState, country: string, owner: string | null): GameState {
	const before = state.owners[country];
	const owners = { ...state.owners };
	if (owner) owners[country] = owner;
	else delete owners[country];
	const { [country]: _, ...fortresses } = state.fortresses;
	const lostAll = before && before !== owner && !Object.values(owners).includes(before) ? before : null;
	const players =
		lostAll || owner
			? state.players.map((p) => (p.id === lostAll ? { ...p, lostAll: true } : p.id === owner && p.lostAll ? { ...p, lostAll: false } : p))
			: state.players;
	// 9.5 (owner's decision): defences belong to the country; a country that becomes free loses them.
	let defences = state.defences;
	if (!owner && defences?.[country]) {
		const { [country]: __, ...rest } = defences;
		defences = rest;
	}
	return { ...state, owners, fortresses, players, ...(defences !== state.defences ? { defences } : {}) };
}

/**
 * What happens with an answer, accepted or not (rejected, or time ran out),
 * depending on what it was for. Used by the check (resolveCheck) and the answer timer (tick).
 */
function answerOutcome(state: GameState, accepted: boolean, ctx: Ctx, failReason: FailReason): GameState {
	const step = state.step;
	if (step.name !== 'name' && step.name !== 'check') return state;
	const purpose: AnswerPurpose = step.purpose ?? (step.actor ? 'backup' : 'claim');
	const player = step.actor ?? currentPlayerId(state);
	const { country, category } = step;
	const person = step.name === 'check' ? step.person : undefined;
	const personId = step.name === 'check' ? step.personId : undefined;
	const at = step.name === 'name' ? step.deadline : ctx.now;

	/** Puts the name in the player's names box and marks the person as used (2.4). */
	const remember = (s: GameState): GameState =>
		person === undefined
			? s
			: {
					...s,
					players: s.players.map((p) => (p.id === player ? { ...p, names: [...p.names, person] } : p)),
					usedNames: { ...s.usedNames, [personKey(person, personId)]: { player, person } },
				};
	const claim = (s: GameState): GameState => ({
		...setOwner(remember(s), country, player),
		log: [...s.log, { type: 'claimed', player, country, person: person ?? '', category, at: ctx.now }],
	});
	const failed = (s: GameState): GameState => ({
		...s,
		lastFailed: { country, player },
		log: [...s.log, { type: 'failed', player, country, reason: failReason, person, at }],
	});

	switch (purpose) {
		case 'claim':
		case 'backup':
			if (accepted) return afterClaimed(claim(state), purpose === 'backup', ctx);
			return afterFailedClaim(failed(state), player, country, category, purpose === 'backup', ctx);

		case 'revolt':
			// Revolution's second part: claiming the freed country (the turn ends after it).
			if (accepted) return continueTurn(claim(state), ctx);
			return afterFailedClaim(failed(state), player, country, category, true, ctx);

		case 'defend': {
			// Revolution: the owner named someone in time and keeps their country.
			if (accepted) {
				const kept = remember(state);
				return endTurn({ ...kept, log: [...kept.log, { type: 'defended', player, country, person: person ?? '', at: ctx.now }] }, ctx);
			}
			// They didn't: the country is free, and the player who played Revolution may claim it straight away.
			const freed = setOwner(state, country, null);
			return {
				...freed,
				log: [...freed.log, { type: 'revolted', player, country, at }],
				step: {
					name: 'name',
					category: 'any',
					country,
					deadline: ctx.now + freed.settings.answerSeconds * 1000,
					actor: currentPlayerId(freed),
					purpose: 'revolt',
				},
			};
		}

		case 'swap': {
			// Swap: accepted → the two players trade the countries. Either way the turn ends.
			const give = step.give;
			const other = state.owners[country];
			if (accepted && give && other && state.owners[give] === player) {
				let traded = setOwner(setOwner(remember(state), country, player), give, other);
				traded = { ...traded, log: [...traded.log, { type: 'swapped', player, other, got: country, gave: give, person: person ?? '', at: ctx.now }] };
				return endTurn(traded, ctx);
			}
			return endTurn({ ...state, log: [...state.log, { type: 'failed', player, country, reason: failReason, person, at }] }, ctx);
		}

		case 'duel': {
			// 7.4: accepted → the other player's go. Failed → that player loses the duel,
			// unless they're the defender with a skip left (9.5: used automatically).
			// 8.2 Tag in: the answer is given by an ally, for `side`.
			const a = state.attack;
			if (!a) return endTurn(state, ctx);
			const side = step.for ?? player;
			const by = step.for ? { by: player } : {};
			const other = side === a.attacker ? a.defender : a.attacker;
			if (accepted) {
				const named = remember(state);
				return nextDuelGo(
					{
						...named,
						attack: { ...a, names: [...a.names, { player: side, person: person ?? '', ...by }] },
						log: [...named.log, { type: 'duel-named', player: side, country, person: person ?? '', at: ctx.now }],
					},
					other,
					ctx,
				);
			}
			if (side === a.defender && a.skips > 0) {
				return nextDuelGo(
					{
						...state,
						attack: { ...a, skips: a.skips - 1, names: [...a.names, { player: side, skipped: true }] },
						log: [...state.log, { type: 'duel-skip', player: side, country, reason: failReason, ...(person ? { person } : {}), at }],
					},
					a.attacker,
					ctx,
				);
			}
			return finishAttack(state, other, side, failReason, person, ctx);
		}

		case 'blitz': {
			// 7.6: accepted → that category is done (all of them: the attacker wins). Rejected → try
			// again while time is left (the clock stopped during the check). Time up or giving up → the attacker loses.
			const a = state.attack;
			const b = a?.blitz;
			if (!a || !b || category === 'any') return endTurn(state, ctx);
			const by = step.for ? { by: player } : {};
			if (accepted) {
				const named = remember(state);
				const done = [...b.done, category];
				const next: GameState = {
					...named,
					attack: { ...a, names: [...a.names, { player: a.attacker, person: person ?? '', ...by }], blitz: { ...b, done } },
					log: [...named.log, { type: 'blitz-named', player: a.attacker, country, category, person: person ?? '', ...by, at: ctx.now }],
				};
				const left = CONFIG.blitzCategories.filter((c) => !done.includes(c));
				if (left.length === 0) return finishAttack(next, a.attacker, a.defender, 'rejected', undefined, ctx);
				return blitzGo(next, left[0], ctx);
			}
			if (failReason === 'rejected' && b.msLeft > 0) {
				return blitzGo(
					{ ...state, log: [...state.log, { type: 'blitz-miss', player: a.attacker, country, category, ...(person ? { person } : {}), at }] },
					category,
					ctx,
				);
			}
			return finishAttack(state, a.defender, a.attacker, failReason, person, ctx);
		}

		case 'race': {
			// Open Season on one screen: the first accepted answer wins; otherwise the next player tries.
			if (accepted) return endTurn(claim(state), ctx);
			const next = { ...state, log: [...state.log, { type: 'failed' as const, player, country, reason: failReason, person, at }] };
			const [racer, ...rest] = step.queue ?? [];
			if (!racer) return endTurn({ ...next, log: [...next.log, { type: 'race-over', country, at: ctx.now }] }, ctx);
			return {
				...next,
				step: { name: 'name', category: 'any', country, deadline: ctx.now + next.settings.answerSeconds * 1000, actor: racer, purpose: 'race', queue: rest },
			};
		}
	}
}

/** The Shield pause is over: Revolution, Swap or the attack goes ahead. */
function goAhead(state: GameState, ctx: Ctx): GameState {
	const step = state.step;
	if (step.name !== 'shield') return state;
	if (step.action === 'attack') {
		// 7.4: a category is drawn (never Friends & Family: owner's decision). Scouts: draw 2, pick one.
		const a = state.attack;
		if (!a) return endTurn(state, ctx);
		// 7.6 Blitz (room setting). Betrayal is always a duel (the card says so: owner's decision).
		if (state.settings.attackStyle === 'blitz' && a.via !== 'betrayal') return startBlitz(state, ctx);
		if (hasUpgrade(state, a.attacker, 'scouts')) {
			return { ...state, step: { name: 'scout', categories: duelCategories(CONFIG.scoutsCategories, ctx.rng), deadline: ctx.now + CONFIG.scoutsSeconds * 1000 } };
		}
		return startDuel(state, duelCategories(1, ctx.rng)[0], false, ctx);
	}
	if (step.action === 'revolution') {
		// The owner has 15 seconds to name a new person from their country, any category.
		return {
			...state,
			step: { name: 'name', category: 'any', country: step.country, deadline: ctx.now + CONFIG.revolutionSeconds * 1000, actor: step.owner, purpose: 'defend' },
		};
	}
	// Swap: draw a card (a wildcard goes to your hand and you draw again), then name a person from the target.
	let next = state;
	let card: Card | null = null;
	for (let i = 0; i < 50 && card?.kind !== 'category'; i++) {
		const taken = takeCard(next, ctx.rng);
		card = taken.card;
		next = { ...taken.state, log: [...taken.state.log, { type: 'drew', player: step.by, card, at: ctx.now }] };
		if (card.kind === 'wildcard') {
			const wild = card.wildcard;
			next = { ...next, players: next.players.map((p) => (p.id === step.by ? { ...p, hand: [...p.hand, wild] } : p)) };
		}
	}
	const category = card?.kind === 'category' ? card.category : 'athletes';
	return {
		...next,
		step: { name: 'name', category, country: step.country, deadline: ctx.now + next.settings.answerSeconds * 1000, purpose: 'swap', give: step.give },
	};
}

/** Common checks for an action by `playerId` in step `step`. Returns the ticked state and an error, if any. */
function begin(state: GameState, playerId: string, step: Step['name'], ctx: Ctx): Outcome {
	const ticked = tick(state, ctx);
	if (ticked.step.name === 'over') return fail(ticked, 'game-over', 'The game is over.');
	// Naming and the check belong to whoever is answering (Back-Up, Revolution's owner, Open Season).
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
	// 9.1: one action, claim or attack. After attacking (Blitzkrieg: may attack again) there's no claim.
	if ((start.state.turnEffects.attacks ?? 0) > 0) return fail(start.state, 'wrong-step', 'You attacked this turn: attack again or end your turn.');
	const taken = takeCard(start.state, ctx.rng);
	const card = taken.card;
	let next: GameState = { ...taken.state, log: [...taken.state.log, { type: 'drew', player: playerId, card, at: ctx.now }] };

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
			step: {
				name: 'name',
				category: next.step.category,
				country,
				// Extra time (9.6) bought before picking.
				deadline: ctx.now + (next.settings.answerSeconds + (next.turnEffects.extraTime ? CONFIG.extraTimeSeconds : 0)) * 1000,
			},
			log: [...next.log, { type: 'picked', player: playerId, country, at: ctx.now }],
		},
	};
}

/** A name that has already been used this game (2.4), as the warning to show, or null. */
function usedNameProblem(state: GameState, person: string, personId?: string): string | null {
	const used = state.usedNames[personKey(person, personId)];
	return used ? `${used.person} has already been named by ${getPlayer(state, used.player).name}. Try someone else.` : null;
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
	if (!normalizeName(person)) return fail(next, 'name-empty', 'Type a name first.');
	const used = usedNameProblem(next, person, personId);
	if (used) return fail(next, 'name-used', used);
	const { category, country, actor, purpose, give, queue, for: side } = next.step;
	// 7.6 Blitz: the attacker's clock stops while the answer is checked; keep the time left.
	const a = next.attack;
	const attackNow =
		purpose === 'blitz' && a?.blitz
			? { attack: { ...a, blitz: { ...a.blitz, msLeft: Math.max(0, next.step.paused ? next.step.paused.remainingMs : next.step.deadline - ctx.now) } } }
			: {};
	return {
		state: {
			...next,
			...attackNow,
			step: {
				name: 'check',
				category,
				country,
				person: person.trim(),
				...(personId ? { personId } : {}),
				...(actor ? { actor } : {}),
				...(purpose ? { purpose } : {}),
				...(give ? { give } : {}),
				...(queue ? { queue } : {}),
				...(side ? { for: side } : {}),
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
 * (Revolution, Swap and Open Season answers go their own way: see answerOutcome.)
 */
export function resolveCheck(state: GameState, playerId: string, accepted: boolean, ctx: Ctx): Outcome {
	// The check isn't timed by the answer timer, but the game clock still runs.
	const start = begin(state, playerId, 'check', ctx);
	if (start.error) return start;
	return { state: answerOutcome(start.state, accepted, ctx, 'rejected') };
}

/**
 * Ends the current player's turn with no claim: used by online rooms when the
 * player is disconnected (not in the rulebook; the owner's choice). Counts as a
 * turn. A country they had picked stays free. Only while it's up to them
 * (drawing, choosing, picking, naming their own claim, arranging Spy's cards).
 */
export function passTurn(state: GameState, playerId: string, ctx: Ctx): Outcome {
	const ticked = tick(state, ctx);
	if (ticked.step.name === 'over') return fail(ticked, 'game-over', 'The game is over.');
	if (playerId !== currentPlayerId(ticked)) return fail(ticked, 'not-your-turn', 'It isn’t their turn.');
	const step = ticked.step;
	const theirs =
		step.name === 'draw' || step.name === 'choose' || step.name === 'pick' || step.name === 'spy' || (step.name === 'name' && !step.actor && !step.purpose);
	if (!theirs) return fail(ticked, 'wrong-step', 'Not now.');
	let next = ticked;
	if (step.name === 'name') next = { ...next, lastFailed: { country: step.country, player: playerId } };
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
// Phase 6b: Revolution, Swap, Open Season, Fortress, Sabotage, Spy, Reverse, Shield.
// ---------------------------------------------------------------------------

/** The wildcards that can be played (all 18 since Phase 7c). */
export const PLAYABLE_WILDCARDS: readonly WildcardId[] = [
	'knowitall',
	'passport',
	'double-trouble',
	'back-up',
	'revolution',
	'swap',
	'open-season',
	'fortress',
	'sabotage',
	'spy',
	'reverse',
	'shield',
	'jackpot',
	'embargo',
	'attack',
	'navy',
	'alliance',
	'betrayal',
];

/** 6.4: the wildcards that only exist in Slow-paced and Infinite (they need Fame). */
export const FAME_WILDCARDS: readonly WildcardId[] = ['jackpot', 'embargo'];

/** Played at the start of your own turn, before drawing (6.1); everything except the Anytime cards. */
const START_OF_TURN: readonly WildcardId[] = PLAYABLE_WILDCARDS.filter((w) => w !== 'back-up' && w !== 'shield');

type WildcardView = Pick<
	GameState,
	'step' | 'turnOrder' | 'turnIndex' | 'turnEffects' | 'owners' | 'settings' | 'direction' | 'fortresses'
> &
	Partial<Pick<GameState, 'defences' | 'alliances'>> & {
		players: { id: string; hand: WildcardId[] | null; turnsTaken: number; embargoed?: boolean; fame: number; upgrades?: UpgradeId[] }[];
	};

/** What a played card may target: the countries (and, for Swap, your country to give; for Sabotage, the categories; for Embargo, the players). */
export interface WildcardTargets {
	countries?: string[];
	give?: string[];
	categories?: Category[];
	players?: string[];
}

/** The choices that go with playing a card (Fortress, Revolution, Swap, Sabotage), checked by playWildcard. */
export interface WildcardChoices {
	country?: string;
	give?: string;
	category?: Category;
	/** Embargo: the player who gets no Fame next round. */
	player?: string;
	/** Open Season: everyone answers at once (online) instead of one after another (one screen). */
	together?: boolean;
}

/** The countries and categories a card may target right now (for the page, and checked by the server). */
export function wildcardTargets(state: WildcardView, playerId: string, wildcard: WildcardId, map: MapData): WildcardTargets {
	const mine = Object.keys(state.owners).filter((c) => state.owners[c] === playerId);
	// Revolution and Swap: another player's country, not protected by a Fortress, and not your ally's (8.2).
	const ally = allyOf(state, playerId);
	const theirs = Object.keys(state.owners).filter((c) => state.owners[c] !== playerId && state.owners[c] !== ally && !state.fortresses[c]);
	switch (wildcard) {
		case 'fortress':
			return { countries: mine.filter((c) => !state.fortresses[c]) };
		case 'revolution':
			return { countries: theirs };
		case 'swap':
			return { countries: theirs, give: mine };
		case 'sabotage': {
			const target = nextPlayerId(state);
			return {
				countries: claimableCountries({ ...state, turnEffects: { ...NEW_TURN } }, target, map),
				categories: CATEGORIES.filter((c) => c !== 'friends-family' || state.settings.friendsFamily),
			};
		}
		case 'alliance':
			// 8.1: another player who isn't in an alliance.
			return { players: state.players.filter((p) => p.id !== playerId && !allyOf(state, p.id)).map((p) => p.id) };
		case 'betrayal':
			// One of your ally's countries (not protected by a Fortress).
			return { countries: attackTargets(state, playerId, map, 'betrayal') };
		case 'attack':
		case 'navy':
			// 7.2: Attack: a country next to yours (anywhere with the Navy upgrade); Navy: anywhere.
			return { countries: attackTargets(state, playerId, map, wildcard) };
		case 'embargo':
			// Another player who isn't already under an Embargo.
			return { players: state.players.filter((p) => p.id !== playerId && !p.embargoed).map((p) => p.id) };
		default:
			return {};
	}
}

/**
 * Can `playerId` play this wildcard right now (6.1–6.4)? Null if yes, otherwise
 * why not. The server checks every play with this; the page uses it to show the Play button.
 */
export function canPlayWildcard(state: WildcardView, playerId: string, wildcard: WildcardId, map: MapData, now: number): string | null {
	if (state.step.name === 'over') return 'The game is over.';
	const hand = state.players.find((p) => p.id === playerId)?.hand;
	if (!hand?.includes(wildcard)) return 'You don’t have that wildcard.';
	if (!PLAYABLE_WILDCARDS.includes(wildcard)) return 'This wildcard can’t be played yet: it comes in a later phase.';
	if (FAME_WILDCARDS.includes(wildcard) && !fameOn(state.settings)) return 'This wildcard is only for Slow-paced and Infinite (it needs Fame).';

	// Back-Up (Anytime): right after another player fails to claim a country.
	if (wildcard === 'back-up') {
		const step = state.step;
		if (step.name !== 'backup' || now >= step.deadline) return 'Play Back-Up right after another player fails to claim a country.';
		if (step.failedBy === playerId) return 'Back-Up is for when another player fails, not you.';
		if (step.country in state.owners) return 'That country isn’t free any more.';
		return null;
	}
	// Shield (Anytime): when one of your countries is revolted or swapped.
	if (wildcard === 'shield') {
		const step = state.step;
		if (step.name !== 'shield' || now >= step.deadline) return 'Play Shield when one of your countries is attacked, revolted or swapped.';
		if (step.owner !== playerId) return 'Shield protects your own countries.';
		return null;
	}

	// Everything else: at the start of your own turn, before you draw, one wildcard per turn (6.1).
	if (currentPlayerId(state) !== playerId) return 'Play it at the start of your own turn.';
	if (state.step.name !== 'draw') return 'Play it at the start of your turn, before you draw.';
	if (state.turnEffects.played) return 'You’ve already played a wildcard this turn.';
	if (!START_OF_TURN.includes(wildcard)) return 'This wildcard can’t be played now.';
	// After an attack (Blitzkrieg), only another attack.
	if ((state.turnEffects.attacks ?? 0) > 0 && wildcard !== 'attack' && wildcard !== 'navy' && wildcard !== 'betrayal') return 'You attacked this turn: only another attack now.';

	const targets = wildcardTargets(state, playerId, wildcard, map);
	switch (wildcard) {
		case 'passport':
		case 'open-season':
			return map.codes.every((code) => code in state.owners) ? 'There are no free countries left.' : null;
		case 'knowitall':
		case 'double-trouble':
			// They still claim the usual way: you need a country to claim.
			return claimableCountries(state, playerId, map).length === 0 ? 'You have no free country to claim next to your empire.' : null;
		case 'revolution':
		case 'swap':
			// 7.1: nothing is taken from another player during the peace period.
			if (!peaceIsOver(state)) return `Not during the peace period: every player needs ${CONFIG.peaceTurnsPerPlayer} turns first.`;
			if (wildcard === 'swap' && !targets.give?.length) return 'You need a country of your own to trade.';
			return targets.countries?.length ? null : 'No other player has a country you can target (Fortress protects some).';
		case 'fortress':
			return targets.countries?.length ? null : 'You have no country to protect.';
		case 'sabotage':
			// 8.2: you can't Sabotage your ally.
			if (allyOf(state, playerId) === nextPlayerId(state)) return `You can’t Sabotage your ally.`;
			return targets.countries?.length ? null : 'The next player has no free country they could claim.';
		case 'alliance':
			if (allyOf(state, playerId)) return 'You’re already in an alliance (one at a time).';
			return targets.players?.length ? null : 'Every other player is already in an alliance.';
		case 'betrayal':
			if (!allyOf(state, playerId)) return 'Betrayal ends an alliance: you aren’t in one.';
			return attackProblem(state, playerId, map, 'betrayal');
		case 'spy':
		case 'reverse':
		case 'jackpot':
			return null;
		case 'embargo':
			return targets.players?.length ? null : 'Every other player is already under an Embargo.';
		case 'attack':
		case 'navy':
			return attackProblem(state, playerId, map, wildcard);
		default:
			return 'This wildcard can’t be played now.';
	}
}

/**
 * Plays a wildcard (6.1–6.4). It's shown to everyone and then discarded (6.3).
 * - KnowItAll: don't draw; choose any category (then chooseCategory).
 * - Passport: draw as usual, then claim a free country anywhere.
 * - Double Trouble: draw and claim twice this turn, one after the other.
 * - Back-Up: one try at the country another player just failed, same category.
 * - Revolution: target another player's country; after the Shield pause the owner has
 *   15 s to name a new person from it (any category), or it becomes free and you may
 *   claim it straight away (any category). Replaces your turn.
 * - Swap: target another player's country and choose one of yours; after the Shield
 *   pause, draw a card and name a person from the target: accepted → you trade. Replaces your turn.
 * - Open Season: a random free country; everyone races to name a person from it
 *   (any category); the first accepted answer wins it. Replaces your turn.
 * - Fortress: one of your countries can't be revolted or swapped (or attacked, Phase 7) for 3 rounds. Then play normally.
 * - Sabotage: you choose the category and the country (a legal pick for them) for the next player's turn. Then play normally.
 * - Spy: look at the next 3 cards and put them back in any order (arrangeSpy). Then play normally.
 * - Reverse: turn order changes direction. Then play normally.
 * - Shield: cancels a Revolution or Swap on your country during the Shield pause; the other card is used up.
 * - Jackpot (Slow-paced and Infinite): get 5 Fame. Then play normally.
 * - Embargo (Slow-paced and Infinite): pick another player; they get no Fame at their next collection. Then play normally.
 * - Attack: duel for a country another player owns next to yours (anywhere with the Navy upgrade). Replaces your turn.
 * - Navy: duel for a country another player owns, anywhere. Replaces your turn.
 * - Shield also cancels an attack on your country (during the same Shield pause).
 */
export function playWildcard(state: GameState, playerId: string, wildcard: WildcardId, ctx: Ctx, choices: WildcardChoices = {}): Outcome {
	const next = tick(state, ctx);
	const problem = canPlayWildcard(next, playerId, wildcard, ctx.map, ctx.now);
	if (problem) return fail(next, PLAYABLE_WILDCARDS.includes(wildcard) ? 'cannot-play' : 'not-implemented', problem);

	// Check the choices that go with the card.
	const targets = wildcardTargets(next, playerId, wildcard, ctx.map);
	if (targets.countries && (!choices.country || !targets.countries.includes(choices.country))) {
		return fail(next, 'cannot-play', 'Pick one of the highlighted countries.');
	}
	if (targets.give && (!choices.give || !targets.give.includes(choices.give))) return fail(next, 'cannot-play', 'Pick a country of yours to give.');
	if (targets.categories && (!choices.category || !targets.categories.includes(choices.category))) {
		return fail(next, 'cannot-play', 'Choose a category.');
	}
	if (targets.players && (!choices.player || !targets.players.includes(choices.player))) return fail(next, 'cannot-play', 'Choose a player.');

	const players = next.players.map((p) => {
		if (p.id !== playerId) return p;
		const i = p.hand.indexOf(wildcard);
		return { ...p, hand: [...p.hand.slice(0, i), ...p.hand.slice(i + 1)] };
	});
	const target =
		wildcard === 'sabotage' ? nextPlayerId(next) : wildcard === 'embargo' || wildcard === 'alliance' ? choices.player : wildcard === 'betrayal' ? (allyOf(next, playerId) ?? undefined) : undefined;
	const played: GameState = {
		...next,
		players,
		log: [
			...next.log,
			{
				type: 'played',
				player: playerId,
				wildcard,
				at: ctx.now,
				...(choices.country ? { country: choices.country } : {}),
				...(choices.give ? { give: choices.give } : {}),
				...(choices.category ? { category: choices.category } : {}),
				...(target ? { target } : {}),
			},
		],
	};
	const effects = (extra: Partial<TurnEffects>): TurnEffects => ({ ...played.turnEffects, played: wildcard, ...extra });

	switch (wildcard) {
		case 'back-up': {
			if (played.step.name !== 'backup') return fail(next, 'cannot-play', 'Too late.');
			const { category, country } = played.step;
			return {
				state: {
					...played,
					step: { name: 'name', category, country, deadline: ctx.now + played.settings.answerSeconds * 1000, actor: playerId, purpose: 'backup' },
				},
			};
		}
		case 'shield': {
			if (played.step.name !== 'shield') return fail(next, 'cannot-play', 'Too late.');
			const { country, action } = played.step;
			// Cancelled: nothing happens, and the turn of the player who played Revolution/Swap ends.
			const shielded = { ...played, attack: null, log: [...played.log, { type: 'shielded' as const, player: playerId, country, action, at: ctx.now }] };
			return { state: endTurn(shielded, ctx) };
		}
		case 'knowitall':
			return { state: { ...played, turnEffects: effects({}), step: { name: 'choose' } } };
		case 'passport':
			return { state: { ...played, turnEffects: effects({ anywhere: true }) } };
		case 'double-trouble':
			return { state: { ...played, turnEffects: effects({ claimsLeft: 2 }) } };
		case 'revolution':
		case 'swap': {
			const country = choices.country!;
			return {
				state: {
					...played,
					turnEffects: effects({ claimsLeft: 0 }),
					step: {
						name: 'shield',
						action: wildcard,
						by: playerId,
						owner: played.owners[country],
						country,
						...(wildcard === 'swap' ? { give: choices.give } : {}),
						deadline: ctx.now + CONFIG.shieldSeconds * 1000,
					},
				},
			};
		}
		case 'open-season': {
			const free = ctx.map.codes.filter((c) => !(c in played.owners));
			const country = free[Math.min(free.length - 1, Math.floor(ctx.rng() * free.length))];
			const deadline = ctx.now + played.settings.answerSeconds * 1000;
			if (choices.together) return { state: { ...played, turnEffects: effects({ claimsLeft: 0 }), step: { name: 'race', country, deadline } } };
			// One screen: each player tries in turn order, starting with the player who played it.
			const n = played.turnOrder.length;
			const order = Array.from({ length: n }, (_, k) => played.turnOrder[(((played.turnIndex + played.direction * k) % n) + n) % n]);
			return {
				state: {
					...played,
					turnEffects: effects({ claimsLeft: 0 }),
					step: { name: 'name', category: 'any', country, deadline, actor: order[0], purpose: 'race', queue: order.slice(1) },
				},
			};
		}
		case 'fortress':
			return {
				state: {
					...played,
					turnEffects: effects({}),
					fortresses: { ...played.fortresses, [choices.country!]: { owner: playerId, roundsLeft: CONFIG.fortressRounds } },
				},
			};
		case 'sabotage':
			return {
				state: { ...played, turnEffects: effects({}), sabotage: { by: playerId, target: target!, country: choices.country!, category: choices.category! } },
			};
		case 'reverse':
			return { state: { ...played, turnEffects: effects({}), direction: played.direction === 1 ? -1 : 1 } };
		case 'jackpot':
			return {
				state: {
					...played,
					turnEffects: effects({}),
					players: played.players.map((p) => (p.id === playerId ? { ...p, fame: p.fame + CONFIG.jackpotFame } : p)),
				},
			};
		case 'embargo':
			return {
				state: { ...played, turnEffects: effects({}), players: played.players.map((p) => (p.id === target ? { ...p, embargoed: true } : p)) },
			};
		case 'attack':
		case 'navy': {
			// Replaces your turn: a free attack (a Castle still costs 3 Fame extra).
			const launched = launchAttack({ ...played, turnEffects: effects({}) }, playerId, choices.country!, wildcard, ctx);
			return launched.error ? fail(next, 'cannot-play', launched.error.message) : launched;
		}
		case 'alliance':
			// 8.1: the offer waits for the other player; the card is used up either way. Then play normally.
			return {
				state: { ...played, turnEffects: effects({}), step: { name: 'alliance', from: playerId, to: target!, deadline: ctx.now + CONFIG.allianceOfferSeconds * 1000 } },
			};
		case 'betrayal': {
			// 8.4: end the alliance and duel your former ally straight away (+15 s per answer). Replaces your turn.
			const launched = launchAttack({ ...played, turnEffects: effects({}) }, playerId, choices.country!, 'betrayal', ctx);
			if (launched.error) return fail(next, 'cannot-play', launched.error.message);
			return { state: breakAlliance(launched.state, playerId, true, ctx.now) };
		}
		case 'spy': {
			// The next cards are decided now (hidden from everyone else) and shown to the spy.
			let s = played;
			const upcoming = [...s.upcoming];
			while (upcoming.length < CONFIG.spyCards) upcoming.push(drawCard(s.settings, ctx.rng));
			s = { ...s, upcoming };
			return { state: { ...s, turnEffects: effects({}), step: { name: 'spy', cards: upcoming.slice(0, CONFIG.spyCards) } } };
		}
		default:
			return fail(next, 'not-implemented', 'This wildcard comes in a later phase.');
	}
}

/** Spy: put the next cards back in this order (positions of the cards shown, e.g. [2, 0, 1]). Then play normally. */
export function arrangeSpy(state: GameState, playerId: string, order: number[], ctx: Ctx): Outcome {
	const start = begin(state, playerId, 'spy', ctx);
	if (start.error) return start;
	const next = start.state;
	if (next.step.name !== 'spy') return start;
	const cards = next.step.cards;
	const valid = Array.isArray(order) && order.length === cards.length && [...order].sort().every((v, i) => v === i);
	if (!valid) return fail(next, 'wrong-step', 'Put each card in a place.');
	return {
		state: { ...next, upcoming: [...order.map((i) => cards[i]), ...next.upcoming.slice(cards.length)], step: { name: 'draw' } },
	};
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
// Open Season online: everyone races at once (the server checks each answer)
// ---------------------------------------------------------------------------

/** Can this player answer in the Open Season race now? Null if yes (also checks 2.4 once the person is known). */
export function raceProblem(state: GameState, playerId: string, now: number, person?: string, personId?: string): string | null {
	if (state.step.name !== 'race' || now >= state.step.deadline) return 'There’s no Open Season race now.';
	if (!state.players.some((p) => p.id === playerId)) return 'You’re watching this game.';
	if (person !== undefined) return usedNameProblem(state, person, personId);
	return null;
}

/**
 * An answer in the Open Season race was checked. The first accepted answer wins
 * the country and ends the turn; a rejected one changes nothing (try again while time is left).
 */
export function resolveRace(state: GameState, playerId: string, person: string, accepted: boolean, ctx: Ctx, personId?: string): Outcome {
	const next = tick(state, ctx);
	if (next.step.name !== 'race') return fail(next, 'wrong-step', 'The race is over.');
	const { country } = next.step;
	if (!accepted) return { state: { ...next, log: [...next.log, { type: 'failed', player: playerId, country, reason: 'rejected', person, at: ctx.now }] } };
	const used = usedNameProblem(next, person, personId);
	if (used) return fail(next, 'name-used', used);
	let won = setOwner(next, country, playerId);
	won = {
		...won,
		players: won.players.map((p) => (p.id === playerId ? { ...p, names: [...p.names, person] } : p)),
		usedNames: { ...won.usedNames, [personKey(person, personId)]: { player: playerId, person } },
		log: [...won.log, { type: 'claimed', player: playerId, country, person, category: 'any', at: ctx.now }],
	};
	return { state: endTurn(won, ctx) };
}

// ---------------------------------------------------------------------------
// Stubs for later phases. They exist so the types are settled; they refuse for now.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Attacks and duels (section 7, 9.3–9.5, 9.7). Phase 7b. Owner decisions:
//   - A duel never uses Friends & Family: it's drawn again.
//   - The defender's skips (Wall/Fort/Castle, Reinforcements) are used automatically
//     when their answer is rejected, they run out of time or they give up.
//   - Reinforcements: 2 Fame, bought by the defender during the duel, once per duel.
//   - Shield cancels an attack; the Fame (or the card) is spent and the turn ends.
//   - Castle: attacking it always costs 3 Fame extra, also with the Attack or Navy wildcard.
//   - Defences belong to the country: Swap and Buy-out keep them, Revolution removes
//     them (the country is free), a conquest drops them one level.
//   - Blitzkrieg: up to 2 attacks are the turn's action (no claim after attacking).
//   - Veterans: +5 s on the attacker's own answers in duels they start.
// ---------------------------------------------------------------------------

/** Does this player own this army upgrade (9.3)? */
export function hasUpgrade(state: { players: Pick<Player, 'id' | 'upgrades'>[] }, playerId: string, upgrade: UpgradeId): boolean {
	return !!state.players.find((p) => p.id === playerId)?.upgrades?.includes(upgrade);
}

/** `count` different categories for a duel, never Friends & Family (owner's decision). */
function duelCategories(count: number, rng: () => number): Category[] {
	const pool: Category[] = CATEGORIES.filter((c) => c !== 'friends-family');
	const out: Category[] = [];
	while (out.length < count && pool.length > 0) out.push(pool.splice(Math.min(pool.length - 1, Math.floor(rng() * pool.length)), 1)[0]);
	return out;
}

type AttackView = Pick<GameState, 'step' | 'turnOrder' | 'turnIndex' | 'turnEffects' | 'settings' | 'owners' | 'fortresses'> &
	Partial<Pick<GameState, 'defences' | 'alliances'>> & { players: Pick<Player, 'id' | 'fame' | 'turnsTaken' | 'upgrades'>[] };

/** 9.7: you own nothing and no country is free: one free attack on any country with no defences. */
export function freeAttackAllowed(state: Pick<GameState, 'owners'>, playerId: string, map: MapData): boolean {
	return countriesOf(state, playerId).length === 0 && map.codes.every((c) => c in state.owners);
}

/**
 * The countries `playerId` may attack (7.2): another player's country that borders one of
 * yours (land or sea route), not protected by a Fortress. Anywhere with the Navy wildcard
 * or the Navy upgrade. 9.7's free attack: any country with no defences.
 */
export function attackTargets(state: AttackView, playerId: string, map: MapData, via: AttackVia = 'fame'): string[] {
	const ally = allyOf(state, playerId);
	// Betrayal: any of your ally's countries (yours and theirs count as connected, 8.2).
	if (via === 'betrayal') return ally ? Object.keys(state.owners).filter((c) => state.owners[c] === ally && !state.fortresses[c]) : [];
	// 8.2: you can't attack your ally.
	const theirs = Object.keys(state.owners).filter((c) => state.owners[c] !== playerId && state.owners[c] !== ally && !state.fortresses[c]);
	if (via === 'free') return theirs.filter((c) => !state.defences?.[c]);
	if (via === 'navy' || hasUpgrade(state, playerId, 'navy')) return theirs;
	// 8.2: a country next to your ally's countries borders yours too.
	const mine = new Set(withAllyCountries(state, playerId));
	return theirs.filter((c) => (map.neighbours[c] ?? []).some((n) => mine.has(n)));
}

/** What attacking this country costs in Fame: 3 with Fame (free with a wildcard or 9.7), plus 3 for a Castle. */
export function attackCost(state: Partial<Pick<GameState, 'defences'>>, country: string, via: AttackVia): number {
	const base = via === 'fame' ? CONFIG.attackCostFame : 0;
	return base + ((state.defences?.[country] ?? 0) >= defenceLevel('castle') ? CONFIG.castleAttackExtra : 0);
}

/** How many attacks this player may make per turn (Blitzkrieg: 2). */
export const attacksAllowed = (state: { players: Pick<Player, 'id' | 'upgrades'>[] }, playerId: string): number =>
	hasUpgrade(state, playerId, 'blitzkrieg') ? CONFIG.blitzkriegAttacksPerTurn : CONFIG.attacksPerTurn;

/**
 * Can `playerId` start an attack now (7.1–7.3, 9.4)? Null if yes. At the start of your
 * turn instead of claiming (after a "then play normally" wildcard is fine), after the peace period.
 */
export function attackProblem(state: AttackView, playerId: string, map: MapData, via: AttackVia = 'fame'): string | null {
	if (state.step.name === 'over') return 'The game is over.';
	if (via !== 'attack' && via !== 'navy' && via !== 'betrayal' && !fameOn(state.settings)) return 'Attacks with Fame are only in Slow-paced and Infinite.';
	if (currentPlayerId(state) !== playerId) return 'Attack on your own turn.';
	if (state.step.name !== 'draw') return 'Attack at the start of your turn, instead of drawing.';
	if (!peaceIsOver(state)) return `Not during the peace period: every player needs ${CONFIG.peaceTurnsPerPlayer} turns first.`;
	const played = state.turnEffects.played;
	if (played === 'passport' || played === 'double-trouble') return 'You played a card to claim this turn: claim instead.';
	if ((state.turnEffects.attacks ?? 0) >= attacksAllowed(state, playerId)) {
		return hasUpgrade(state, playerId, 'blitzkrieg') ? 'You’ve made both your attacks this turn.' : 'You’ve already attacked this turn (Blitzkrieg allows a second attack).';
	}
	if (via === 'free' && !freeAttackAllowed(state, playerId, map)) return 'The free attack is for when you have no countries and none are free.';
	const targets = attackTargets(state, playerId, map, via);
	if (targets.length === 0) {
		if (via === 'free') return 'Every country has defences.';
		if (via === 'betrayal') return 'Fortress protects every one of your ally’s countries.';
		return 'No other player has a country next to yours you can attack (Fortress protects some; allies can’t attack each other).';
	}
	const fame = state.players.find((p) => p.id === playerId)?.fame ?? 0;
	const cheapest = Math.min(...targets.map((c) => attackCost(state, c, via)));
	if (fame < cheapest) return `An attack costs ${cheapest} Fame (you have ${fame}).`;
	return null;
}

/** Starts the attack: pays, then the Shield pause (6.4), then the duel. `card`: played as a wildcard. */
function launchAttack(state: GameState, playerId: string, country: string, via: AttackVia, ctx: Ctx): Outcome {
	const problem = attackProblem(state, playerId, ctx.map, via);
	if (problem) return fail(state, problem.includes('peace period') ? 'peace-period' : 'cannot-attack', problem);
	if (!attackTargets(state, playerId, ctx.map, via).includes(country)) {
		return fail(state, 'cannot-attack', 'Pick a country another player owns next to yours (glowing on the map).');
	}
	const cost = attackCost(state, country, via);
	const fame = getPlayer(state, playerId).fame;
	if (fame < cost) return fail(state, 'cannot-attack', `Attacking ${country} costs ${cost} Fame (you have ${fame}).`);
	const defender = state.owners[country];
	return {
		state: {
			...state,
			players: state.players.map((p) => (p.id === playerId ? { ...p, fame: p.fame - cost } : p)),
			turnEffects: { ...state.turnEffects, claimsLeft: 0, attacks: (state.turnEffects.attacks ?? 0) + 1 },
			attack: {
				attacker: playerId,
				defender,
				country,
				via,
				cost,
				skips: state.defences?.[country] ?? 0,
				names: [],
				...(via === 'betrayal' ? { bonusSeconds: CONFIG.betrayalExtraSeconds } : {}),
			},
			step: { name: 'shield', action: 'attack', by: playerId, owner: defender, country, deadline: ctx.now + CONFIG.shieldSeconds * 1000 },
			log: [...state.log, { type: 'attack', player: playerId, defender, country, via, cost, at: ctx.now }],
		},
	};
}

/** 7.3, 9.4, 9.7: attack another player's country with Fame (or 9.7's free attack). The wildcards go through playWildcard. */
export function attack(state: GameState, playerId: string, country: string, ctx: Ctx, via: 'fame' | 'free' = 'fame'): Outcome {
	const next = tick(state, ctx);
	if (next.step.name === 'over') return fail(next, 'game-over', 'The game is over.');
	return launchAttack(next, playerId, country, via, ctx);
}

/** Seconds for this player's answer in the duel: 15, +5 for the attacker with Veterans, +15 in a Betrayal duel. */
export function duelSecondsFor(state: Pick<GameState, 'attack'> & { players: Pick<Player, 'id' | 'upgrades'>[] }, playerId: string): number {
	const a = state.attack;
	return CONFIG.duelSeconds + (a?.bonusSeconds ?? 0) + (a && a.attacker === playerId && hasUpgrade(state, playerId, 'veterans') ? CONFIG.veteransSeconds : 0);
}

/**
 * 7.6 Blitz: the attacker's seconds. 60, minus 10 for each skip the defender has (defence level,
 * Reinforcements), never below 20; then Veterans adds +5 per category (owner's decisions).
 */
export function blitzSeconds(skips: number, veterans: boolean): { baseSeconds: number; seconds: number } {
	const baseSeconds = Math.max(CONFIG.blitzMinSeconds, CONFIG.blitzSeconds - CONFIG.blitzSecondsPerDefence * skips);
	return { baseSeconds, seconds: baseSeconds + (veterans ? CONFIG.veteransSeconds * CONFIG.blitzCategories.length : 0) };
}

/** 7.6: the Blitz starts: the attacker's clock runs for all the categories together. */
function startBlitz(state: GameState, ctx: Ctx): GameState {
	const a = state.attack!;
	const { baseSeconds, seconds } = blitzSeconds(a.skips, hasUpgrade(state, a.attacker, 'veterans'));
	const next: GameState = {
		...state,
		attack: { ...a, blitz: { done: [], baseSeconds, seconds, msLeft: seconds * 1000 } },
		log: [...state.log, { type: 'blitz-start', player: a.attacker, country: a.country, seconds, at: ctx.now }],
	};
	return blitzGo(next, CONFIG.blitzCategories[0], ctx);
}

/** 7.6: the attacker names someone for this category, with the time left on their Blitz clock. */
function blitzGo(state: GameState, category: Category, ctx: Ctx): GameState {
	const a = state.attack!;
	return {
		...state,
		step: { name: 'name', category, country: a.country, deadline: ctx.now + (a.blitz?.msLeft ?? 0), actor: a.attacker, purpose: 'blitz' },
	};
}

/** 7.6: the attacker switches to another category still to do (the clock keeps running). */
export function chooseBlitzCategory(state: GameState, playerId: string, category: Category, ctx: Ctx): Outcome {
	const next = tick(state, ctx);
	const step = next.step;
	const b = next.attack?.blitz;
	if (step.name !== 'name' || step.purpose !== 'blitz' || !b) return fail(next, 'wrong-step', 'There’s no Blitz now.');
	if (step.actor !== playerId) return fail(next, 'not-your-turn', 'It isn’t your Blitz.');
	if (!CONFIG.blitzCategories.includes(category) || b.done.includes(category)) return fail(next, 'wrong-step', 'Pick a category you haven’t done yet.');
	return { state: { ...next, step: { ...step, category } } };
}

/** 7.4 step 1–2: the category is set; the attacker answers first. */
function startDuel(state: GameState, category: Category, scouted: boolean, ctx: Ctx): GameState {
	const a = state.attack;
	if (!a) return endTurn(state, ctx);
	const next: GameState = {
		...state,
		attack: { ...a, category },
		log: [...state.log, { type: 'duel-category', player: a.attacker, country: a.country, category, ...(scouted ? { scouted: true } : {}), at: ctx.now }],
	};
	return nextDuelGo(next, a.attacker, ctx);
}

/** The next go in the duel. */
function nextDuelGo(state: GameState, actor: string, ctx: Ctx): GameState {
	const a = state.attack!;
	return {
		...state,
		step: { name: 'name', category: a.category ?? 'athletes', country: a.country, deadline: ctx.now + duelSecondsFor(state, actor) * 1000, actor, purpose: 'duel' },
	};
}

/**
 * 7.5: the duel is over. Attacker wins: the country is theirs with its defences one level
 * lower (9.5). Defender wins: they keep it and take reparations. The winner's +2 Fame comes
 * at the start of their next turn (9.2). Then the attacker may attack again (Blitzkrieg) or the turn ends.
 */
function finishAttack(state: GameState, winner: string, loser: string, reason: FailReason, person: string | undefined, ctx: Ctx): GameState {
	const a = state.attack!;
	let next: GameState = { ...state, attack: null };
	const result = {
		type: 'attack-result' as const,
		player: a.attacker,
		defender: a.defender,
		country: a.country,
		winner,
		loser,
		reason,
		...(person ? { person } : {}),
		...(a.blitz ? { blitz: true } : {}),
		at: ctx.now,
	};
	if (winner === a.attacker) {
		const level = Math.max(0, (state.defences?.[a.country] ?? 0) - 1);
		next = setOwner(next, a.country, a.attacker);
		const { [a.country]: _, ...others } = next.defences ?? {};
		next = {
			...next,
			defences: level > 0 ? { ...others, [a.country]: level } : others,
			players: next.players.map((p) => (p.id === a.attacker ? { ...p, attacksWon: (p.attacksWon ?? 0) + 1 } : p)),
			log: [...next.log, { ...result, defences: level }],
		};
	} else {
		const reparations = fameOn(state.settings) ? Math.min(CONFIG.reparationsFame, getPlayer(state, a.attacker).fame) : 0;
		next = {
			...next,
			players: next.players.map((p) =>
				p.id === a.attacker
					? { ...p, fame: p.fame - reparations }
					: p.id === a.defender
						? { ...p, fame: p.fame + reparations, defencesWon: (p.defencesWon ?? 0) + 1 }
						: p,
			),
			log: [...next.log, { ...result, reparations }],
		};
	}
	// Blitzkrieg: a second attack is allowed; otherwise the turn ends.
	const again: GameState = { ...next, step: { name: 'draw' } };
	if ((next.turnEffects.attacks ?? 0) < attacksAllowed(next, a.attacker) && attackProblem(again, a.attacker, ctx.map) === null) {
		return again;
	}
	return endTurn(next, ctx);
}

/** 9.3 Scouts: the attacker picks the duel's category from the ones drawn. */
export function chooseScoutCategory(state: GameState, playerId: string, category: Category, ctx: Ctx): Outcome {
	const next = tick(state, ctx);
	if (next.step.name !== 'scout') return fail(next, 'wrong-step', 'There’s no category to pick now.');
	if (next.attack?.attacker !== playerId) return fail(next, 'not-your-turn', 'The attacker picks the category.');
	if (!next.step.categories.includes(category)) return fail(next, 'wrong-step', 'Pick one of the categories drawn.');
	return { state: startDuel(next, category, true, ctx) };
}

/** Duel: give up this go (counts as a failed answer: the defender uses a skip if they have one). Blitz: give up the attack. */
export function giveUp(state: GameState, playerId: string, ctx: Ctx): Outcome {
	const next = tick(state, ctx);
	if (next.step.name !== 'name' || (next.step.purpose !== 'duel' && next.step.purpose !== 'blitz')) return fail(next, 'wrong-step', 'You can only give up in a duel or a Blitz.');
	if (next.step.actor !== playerId) return fail(next, 'not-your-turn', 'It isn’t your go.');
	return { state: answerOutcome(next, false, ctx, 'passed') };
}

/** After attacking (Blitzkrieg: when not making the second attack), end your turn. */
export function endTurnAfterAttack(state: GameState, playerId: string, ctx: Ctx): Outcome {
	const start = begin(state, playerId, 'draw', ctx);
	if (start.error) return start;
	if ((start.state.turnEffects.attacks ?? 0) === 0) return fail(start.state, 'wrong-step', 'Draw a card or attack first.');
	return { state: endTurn(start.state, ctx) };
}

// ---------------------------------------------------------------------------
// The shop (9.6) and deals with neighbours (4.8): Slow-paced and Infinite
// ---------------------------------------------------------------------------

type ShopView = Pick<GameState, 'step' | 'turnOrder' | 'turnIndex' | 'turnEffects' | 'settings'> &
	Partial<Pick<GameState, 'owners' | 'defences' | 'attack'>> & {
		players: Pick<Player, 'id' | 'fame' | 'upgrades'>[];
	};

/** The price of a shop item in Fame (9.3, 9.5, 9.6). Defences: the price of that level. */
export function shopPrice(item: ShopItemId): number {
	if ((UPGRADES as readonly string[]).includes(item)) return CONFIG.upgradePrices[item as UpgradeId];
	if ((DEFENCES as readonly string[]).includes(item)) return CONFIG.defencePrices[item as DefenceId];
	if (item === 'reinforcements') return CONFIG.reinforcementsFame;
	return CONFIG.shopPrices[item as keyof typeof CONFIG.shopPrices];
}

/** 9.5: the countries of yours this defence can be built on now (the level below it is there). */
export function defenceTargets(state: Pick<GameState, 'owners'> & Partial<Pick<GameState, 'defences'>>, playerId: string, defence: DefenceId): string[] {
	const below = defenceLevel(defence) - 1;
	return countriesOf(state, playerId).filter((c) => (state.defences?.[c] ?? 0) === below);
}

/** The answer being given is the turn player's own (their claim, Revolution's claim, Swap): Extra time can go on it. */
function ownAnswer(state: Pick<GameState, 'step' | 'turnOrder' | 'turnIndex'>): boolean {
	const step = state.step;
	if (step.name !== 'name') return false;
	return (
		(step.actor ?? currentPlayerId(state)) === currentPlayerId(state) &&
		step.purpose !== 'race' &&
		step.purpose !== 'defend' &&
		step.purpose !== 'duel' &&
		step.purpose !== 'blitz'
	);
}

/**
 * Can `playerId` buy this item now (9.6)? Null if yes, otherwise why not.
 * - Wildcard: before you draw.
 * - Re-roll: once per turn, after drawing a category and before picking a country; always a different category.
 * - Extra time: once per answer, any time before or while you name someone (9.1: the shop comes before drawing).
 */
export function shopProblem(state: ShopView, playerId: string, item: ShopItemId, country?: string): string | null {
	if (!fameOn(state.settings)) return 'The shop is only in Slow-paced and Infinite.';
	if (state.step.name === 'over') return 'The game is over.';
	if (!SHOP_ITEMS.includes(item)) return 'That isn’t in the shop.';
	const fame = state.players.find((p) => p.id === playerId)?.fame ?? 0;
	const afford = () => (fame < shopPrice(item) ? `You need ${shopPrice(item)} Fame (you have ${fame}).` : null);
	// 9.5 Reinforcements: bought by the defender during the duel for their country, once per duel.
	if (item === 'reinforcements') {
		const a = state.attack;
		const inDuel =
			!!a &&
			(state.step.name === 'scout' || ((state.step.name === 'name' || state.step.name === 'check') && (state.step.purpose === 'duel' || state.step.purpose === 'blitz')));
		if (!a || !inDuel || a.defender !== playerId) return 'Reinforcements are bought during a duel for your country.';
		if (a.reinforced) return 'You’ve already sent Reinforcements in this duel.';
		// 7.6 Blitz: Reinforcements take time off the attacker's clock, which never goes below the minimum.
		if (a.blitz && a.blitz.baseSeconds <= CONFIG.blitzMinSeconds) return `The attacker already has the shortest Blitz time (${CONFIG.blitzMinSeconds} s).`;
		return afford();
	}
	if (currentPlayerId(state) !== playerId) return 'You can shop on your own turn.';
	const step = state.step.name;
	const attacked = (state.turnEffects.attacks ?? 0) > 0;
	if ((UPGRADES as readonly string[]).includes(item)) {
		// 9.3: bought once, kept for the game; Veterans → Scouts → Blitzkrieg in order, Navy any time.
		if (step !== 'draw') return 'Buy upgrades at the start of your turn.';
		const owned = state.players.find((p) => p.id === playerId)?.upgrades ?? [];
		if (owned.includes(item as UpgradeId)) return 'You already have it.';
		const i = UPGRADE_ORDER.indexOf(item as UpgradeId);
		if (i > 0 && !owned.includes(UPGRADE_ORDER[i - 1])) return `Buy ${UPGRADE_ORDER[i - 1][0].toUpperCase()}${UPGRADE_ORDER[i - 1].slice(1)} first.`;
		return afford();
	}
	if ((DEFENCES as readonly string[]).includes(item)) {
		if (step !== 'draw') return 'Build defences at the start of your turn.';
		const targets = defenceTargets({ owners: state.owners ?? {}, defences: state.defences }, playerId, item as DefenceId);
		const below = DEFENCES[defenceLevel(item as DefenceId) - 2];
		if (targets.length === 0) return below ? `Build it on a country of yours with a ${below[0].toUpperCase()}${below.slice(1)}.` : 'You have no country without defences.';
		if (country !== undefined && !targets.includes(country)) return below ? `That country needs a ${below[0].toUpperCase()}${below.slice(1)} first.` : 'Pick a country of yours without defences.';
		return afford();
	}
	switch (item) {
		case 'wildcard':
			if (step !== 'draw') return 'Buy a wildcard before you draw.';
			break;
		case 're-roll':
			if (step !== 'pick') return 'Re-roll after you draw a category, before you pick a country.';
			if (state.turnEffects.reRolled) return 'You’ve already re-rolled this turn.';
			break;
		case 'extra-time':
			if (attacked || (step !== 'draw' && step !== 'pick' && !ownAnswer(state))) return 'Buy extra time before you draw, before you pick a country, or while you name someone.';
			if (state.turnEffects.extraTime) return 'You already have extra time for this answer.';
			break;
	}
	return afford();
}

/**
 * Re-roll (9.6): a category card that's different from the one you had (never a
 * wildcard). Every category is equally likely (1.4), so it's one of the others at
 * random. With Friends & Family off, that one is never drawn.
 */
export function rerollCategory(settings: Pick<Settings, 'friendsFamily'>, current: Category, rng: () => number): Category {
	const others = CATEGORIES.filter((c) => c !== current && (c !== 'friends-family' || settings.friendsFamily));
	return others[Math.min(others.length - 1, Math.floor(rng() * others.length))];
}

/** 9.6: buy something in the shop with Fame. The server checks it; everyone sees it in the turn feed. */
export function buy(state: GameState, playerId: string, item: ShopItemId, ctx: Ctx, country?: string): Outcome {
	const next = tick(state, ctx);
	const problem = shopProblem(next, playerId, item, country);
	if (problem) return fail(next, 'cannot-buy', problem);
	if ((DEFENCES as readonly string[]).includes(item) && !country) return fail(next, 'cannot-buy', 'Pick one of your countries for it.');
	const cost = shopPrice(item);
	let players = next.players.map((p) => (p.id === playerId ? { ...p, fame: p.fame - cost } : p));
	const bought = { type: 'bought' as const, player: playerId, item, cost, at: ctx.now };

	switch (item) {
		case 'wildcard': {
			// Draw from the wildcards only (all 18, like the deck).
			const wildcard = WILDCARDS[Math.min(WILDCARDS.length - 1, Math.floor(ctx.rng() * WILDCARDS.length))];
			players = players.map((p) => (p.id === playerId ? { ...p, hand: [...p.hand, wildcard] } : p));
			return { state: { ...next, players, log: [...next.log, { ...bought, wildcard }] } };
		}
		case 're-roll': {
			if (next.step.name !== 'pick') return fail(next, 'cannot-buy', 'Re-roll after you draw a category.');
			const category = rerollCategory(next.settings, next.step.category, ctx.rng);
			return {
				state: {
					...next,
					players,
					step: { name: 'pick', category },
					turnEffects: { ...next.turnEffects, reRolled: true },
					log: [...next.log, { ...bought, category }],
				},
			};
		}
		case 'extra-time': {
			const add = CONFIG.extraTimeSeconds * 1000;
			let step = next.step;
			if (step.name === 'name') {
				step = step.paused ? { ...step, paused: { ...step.paused, remainingMs: step.paused.remainingMs + add } } : { ...step, deadline: step.deadline + add };
			}
			// Before picking, it's added when the answer timer starts (pick).
			return { state: { ...next, players, step, turnEffects: { ...next.turnEffects, extraTime: true }, log: [...next.log, bought] } };
		}
		case 'veterans':
		case 'scouts':
		case 'blitzkrieg':
		case 'navy':
			players = players.map((p) => (p.id === playerId ? { ...p, upgrades: [...(p.upgrades ?? []), item] } : p));
			return { state: { ...next, players, log: [...next.log, bought] } };
		case 'wall':
		case 'fort':
		case 'castle':
			return {
				state: { ...next, players, defences: { ...next.defences, [country!]: defenceLevel(item) }, log: [...next.log, { ...bought, country }] },
			};
		case 'reinforcements': {
			const a = next.attack!;
			const log = [...next.log, { ...bought, country: a.country }];
			if (a.blitz) {
				// 7.6 Blitz: the attacker loses time (10 s, but never below the minimum).
				const b = a.blitz;
				const { baseSeconds, seconds } = blitzSeconds(a.skips + 1, hasUpgrade(next, a.attacker, 'veterans'));
				const cut = (b.baseSeconds - baseSeconds) * 1000;
				let step = next.step;
				let msLeft = b.msLeft;
				if (step.name === 'name') {
					step = step.paused
						? { ...step, paused: { ...step.paused, remainingMs: Math.max(0, step.paused.remainingMs - cut) } }
						: { ...step, deadline: Math.max(ctx.now, step.deadline - cut) };
				} else msLeft = Math.max(0, msLeft - cut);
				return {
					state: { ...next, players, step, attack: { ...a, skips: a.skips + 1, reinforced: true, blitz: { ...b, baseSeconds, seconds, msLeft } }, log },
				};
			}
			return { state: { ...next, players, attack: { ...a, skips: a.skips + 1, reinforced: true }, log } };
		}
	}
}

/** A Passage or Buy-out offer (4.8). Buy-out names the neighbour's country you want. */
export interface Offer {
	kind: DealKind;
	to: string;
	fame: number;
	country?: string;
}

type OfferView = ShopView & Pick<GameState, 'owners'>;

/**
 * Can `playerId` make Passage or Buy-out offers now (4.8)? Null if yes. Only when
 * you're boxed in, at the start of your turn (before you draw), and at most
 * CONFIG.maxOffersPerTurn offers per turn.
 */
export function offerProblem(state: OfferView, playerId: string, map: MapData): string | null {
	if (!fameOn(state.settings)) return 'Passage and Buy-out are only in Slow-paced and Infinite.';
	if (state.step.name === 'over') return 'The game is over.';
	if (currentPlayerId(state) !== playerId) return 'Make offers on your own turn.';
	if (state.step.name !== 'draw') return 'Make offers before you draw.';
	if ((state.turnEffects.attacks ?? 0) > 0) return 'You attacked this turn.';
	if (!isBoxedIn(state, playerId, map)) return 'Passage and Buy-out are for when you’re boxed in.';
	if ((state.turnEffects.offers ?? 0) >= CONFIG.maxOffersPerTurn) return `You’ve made ${CONFIG.maxOffersPerTurn} offers this turn: that’s the limit.`;
	if ((state.players.find((p) => p.id === playerId)?.fame ?? 0) < 1) return 'You have no Fame to offer.';
	return null;
}

/**
 * 4.8: offer a blocking neighbour Fame for a Passage (cross their countries) or a
 * Buy-out (one of their countries that touches yours). They have
 * CONFIG.offerSeconds to accept or refuse (respondOffer). The Fame changes hands only if they accept.
 */
export function makeOffer(state: GameState, playerId: string, offer: Offer, ctx: Ctx): Outcome {
	const next = tick(state, ctx);
	const problem = offerProblem(next, playerId, ctx.map);
	if (problem) return fail(next, 'cannot-offer', problem);
	if (offer?.kind !== 'passage' && offer?.kind !== 'buyout') return fail(next, 'cannot-offer', 'Choose Passage or Buy-out.');
	const neighbour = blockingNeighbours(next, playerId, ctx.map).find((n) => n.player === offer.to);
	if (!neighbour) return fail(next, 'cannot-offer', 'Make offers to a player whose countries block yours.');
	const fame = Number(offer.fame);
	const have = getPlayer(next, playerId).fame;
	if (!Number.isInteger(fame) || fame < 1) return fail(next, 'cannot-offer', 'Offer at least 1 Fame.');
	if (fame > have) return fail(next, 'cannot-offer', `You only have ${have} Fame.`);
	if (offer.kind === 'buyout' && (!offer.country || !neighbour.countries.includes(offer.country))) {
		return fail(next, 'cannot-offer', 'Pick one of their countries that touches yours.');
	}
	const country = offer.kind === 'buyout' ? offer.country : undefined;
	return {
		state: {
			...next,
			turnEffects: { ...next.turnEffects, offers: (next.turnEffects.offers ?? 0) + 1 },
			step: { name: 'offer', kind: offer.kind, from: playerId, to: offer.to, fame, ...(country ? { country } : {}), deadline: ctx.now + CONFIG.offerSeconds * 1000 },
			log: [...next.log, { type: 'offered', kind: offer.kind, player: playerId, to: offer.to, fame, ...(country ? { country } : {}), at: ctx.now }],
		},
	};
}

/** The neighbour's answer to an offer (accepted, refused or timed out). The turn goes back to drawing. */
function settleOffer(state: GameState, accepted: boolean, at: number, timedOut = false): GameState {
	const step = state.step;
	if (step.name !== 'offer') return state;
	const { kind, from, to, fame, country } = step;
	const deal = { type: 'deal' as const, kind, player: from, to, fame, ...(country ? { country } : {}), at };
	let next: GameState = { ...state, step: { name: 'draw' } };
	if (!accepted) return { ...next, log: [...next.log, { ...deal, accepted: false, ...(timedOut ? { timedOut: true } : {}) }] };
	next = {
		...next,
		players: next.players.map((p) => (p.id === from ? { ...p, fame: p.fame - fame } : p.id === to ? { ...p, fame: p.fame + fame } : p)),
	};
	if (kind === 'buyout' && country) {
		next = setOwner(next, country, from);
	} else {
		// A new Passage, or more turns on one you have.
		const passages = next.passages ?? [];
		const existing = passages.find((p) => p.player === from && p.through === to);
		next = {
			...next,
			passages: existing
				? passages.map((p) => (p === existing ? { ...p, turnsLeft: p.turnsLeft + CONFIG.passageTurns } : p))
				: [...passages, { player: from, through: to, turnsLeft: CONFIG.passageTurns }],
		};
	}
	return { ...next, log: [...next.log, { ...deal, accepted: true }] };
}

/** 4.8: the neighbour accepts or refuses the offer made to them. */
export function respondOffer(state: GameState, playerId: string, accept: boolean, ctx: Ctx): Outcome {
	const next = tick(state, ctx);
	if (next.step.name === 'over') return fail(next, 'game-over', 'The game is over.');
	if (next.step.name !== 'offer') return fail(next, 'wrong-step', 'There’s no offer to answer.');
	if (next.step.to !== playerId) return fail(next, 'not-your-turn', 'This offer isn’t for you.');
	return { state: settleOffer(next, accept === true, ctx.now) };
}

// ---------------------------------------------------------------------------
// Alliances (section 8). Phase 7c. Owner decisions:
//   - The other player has 20 s to accept; no answer counts as a refusal. Either way the
//     card is used up and the turn goes on as usual ("then play normally").
//   - 8.2 "connected": you may claim free countries next to your ally's countries and attack
//     countries that border them; the allies' combined chain counts for 8.3. Your own chain
//     (Fame income, tie-breaks) stays your own.
//   - 8.3: checked when the time runs out: allies with a combined chain of 15 both win.
//   - 8.2 Tag in: once per duel (or Blitz) for each side, on your ally's go; you give that
//     answer (a fresh duel timer; in a Blitz the attacker's clock keeps running). The name
//     goes in your names box.
//   - Betrayal: always a duel (also in Blitz rooms), +15 s per answer for both players.
// ---------------------------------------------------------------------------

/** 8.1: the other player's answer to the alliance offer (or no answer in time). The turn goes on. */
function settleAlliance(state: GameState, accepted: boolean, at: number, timedOut = false): GameState {
	const step = state.step;
	if (step.name !== 'alliance') return state;
	const { from, to } = step;
	// Only one alliance each (8.1): if either is in one by now, it can't happen.
	const ok = accepted && !allyOf(state, from) && !allyOf(state, to);
	return {
		...state,
		step: { name: 'draw' },
		alliances: ok ? [...(state.alliances ?? []), [from, to]] : (state.alliances ?? []),
		log: [...state.log, { type: 'alliance', player: from, to, accepted: ok, ...(timedOut ? { timedOut: true } : {}), at }],
	};
}

/** 8.1: the player offered an alliance accepts or refuses it. */
export function respondAlliance(state: GameState, playerId: string, accept: boolean, ctx: Ctx): Outcome {
	const next = tick(state, ctx);
	if (next.step.name === 'over') return fail(next, 'game-over', 'The game is over.');
	if (next.step.name !== 'alliance') return fail(next, 'wrong-step', 'There’s no alliance offer to answer.');
	if (next.step.to !== playerId) return fail(next, 'not-your-turn', 'This offer isn’t for you.');
	return { state: settleAlliance(next, accept === true, ctx.now) };
}

/** Removes `playerId`'s alliance and says so in the log (8.4: peacefully, or by Betrayal). */
function breakAlliance(state: GameState, playerId: string, betrayal: boolean, at: number): GameState {
	const other = allyOf(state, playerId);
	if (!other) return state;
	return {
		...state,
		alliances: (state.alliances ?? []).filter((p) => !p.includes(playerId)),
		log: [...state.log, { type: 'alliance-ended', player: playerId, other, ...(betrayal ? { betrayal: true } : {}), at }],
	};
}

/** Why `playerId` can't end their alliance now (8.4), or null. At the start of their own turn. */
export function endAllianceProblem(state: Pick<GameState, 'step' | 'turnOrder' | 'turnIndex' | 'turnEffects'> & Partial<Pick<GameState, 'alliances'>>, playerId: string): string | null {
	if (!allyOf(state, playerId)) return 'You aren’t in an alliance.';
	if (currentPlayerId(state) !== playerId) return 'End your alliance at the start of your own turn.';
	if (state.step.name !== 'draw' || (state.turnEffects.attacks ?? 0) > 0) return 'End your alliance at the start of your turn, before you draw.';
	return null;
}

/** 8.4: end your alliance peacefully at the start of your turn. Then play your turn as usual. */
export function endAlliance(state: GameState, playerId: string, ctx: Ctx): Outcome {
	const next = tick(state, ctx);
	if (next.step.name === 'over') return fail(next, 'game-over', 'The game is over.');
	const problem = endAllianceProblem(next, playerId);
	if (problem) return fail(next, 'wrong-step', problem);
	return { state: breakAlliance(next, playerId, false, ctx.now) };
}

/** Why `playerId` can't tag in now (8.2), or null: on their ally's go in a duel or Blitz, once per duel. */
export function tagInProblem(state: Pick<GameState, 'step'> & Partial<Pick<GameState, 'attack' | 'alliances'>>, playerId: string): string | null {
	const step = state.step;
	const a = state.attack;
	if (!a || step.name !== 'name' || (step.purpose !== 'duel' && step.purpose !== 'blitz')) return 'Tag in during a duel, on your ally’s go.';
	if (step.for) return 'Someone has already tagged in for this go.';
	const side = step.actor ?? '';
	if (allyOf(state, playerId) !== side) return 'You can only tag in for your ally.';
	if (playerId === a.attacker || playerId === a.defender) return 'You’re in this duel yourself.';
	if (a.tagged?.includes(side)) return 'Once per duel: you’ve already tagged in.';
	return null;
}

/** 8.2: tag in for your ally and give this answer for them (a duel: a fresh timer; a Blitz: the clock keeps running). */
export function tagIn(state: GameState, playerId: string, ctx: Ctx): Outcome {
	const next = tick(state, ctx);
	if (next.step.name === 'over') return fail(next, 'game-over', 'The game is over.');
	const problem = tagInProblem(next, playerId);
	if (problem) return fail(next, 'wrong-step', problem);
	const step = next.step;
	const a = next.attack!;
	if (step.name !== 'name') return fail(next, 'wrong-step', problem ?? 'Not now.');
	const side = step.actor!;
	const tagged: GameState = {
		...next,
		attack: { ...a, tagged: [...(a.tagged ?? []), side] },
		log: [...next.log, { type: 'tagged', player: playerId, for: side, country: a.country, at: ctx.now }],
	};
	if (step.purpose === 'blitz') return { state: { ...tagged, step: { ...step, actor: playerId, for: side } } };
	const { paused: _, ...rest } = step;
	return { state: { ...tagged, step: { ...rest, actor: playerId, for: side, deadline: ctx.now + duelSecondsFor(next, side) * 1000 } } };
}
