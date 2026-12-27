// Every tunable number in the game, in one place (AGENTS.md).
// Section numbers refer to docs/GAME_RULES.md.

/** The five category cards (1.3), in rulebook order. */
export const CATEGORIES = ['athletes', 'history-science', 'celebrities', 'friends-family', 'fictional'] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_NAMES: Record<Category, string> = {
	athletes: 'Athletes',
	'history-science': 'History & Science',
	celebrities: 'Celebrities',
	'friends-family': 'Friends & Family',
	fictional: 'Fictional Characters',
};

/** Who you name for each category (1.3). */
export const CATEGORY_HINTS: Record<Category, string> = {
	athletes: 'A sportsperson',
	'history-science': 'A historical figure, scientist or inventor',
	celebrities: 'An actor, musician, influencer or other famous person',
	'friends-family': 'Someone every player at the table knows personally',
	fictional: 'A character from a book, film, TV show, game or comic',
};

/** The 18 wildcards (6.4). Their art is public/assets/cards/wildcards/wild-<id>.svg. */
export const WILDCARDS = [
	'knowitall',
	'passport',
	'double-trouble',
	'attack',
	'navy',
	'revolution',
	'swap',
	'open-season',
	'betrayal',
	'alliance',
	'fortress',
	'sabotage',
	'spy',
	'reverse',
	'jackpot',
	'embargo',
	'shield',
	'back-up',
] as const;
export type WildcardId = (typeof WILDCARDS)[number];

export const WILDCARD_NAMES: Record<WildcardId, string> = {
	knowitall: 'KnowItAll',
	passport: 'Passport',
	'double-trouble': 'Double Trouble',
	attack: 'Attack',
	navy: 'Navy',
	revolution: 'Revolution',
	swap: 'Swap',
	'open-season': 'Open Season',
	betrayal: 'Betrayal',
	alliance: 'Alliance',
	fortress: 'Fortress',
	sabotage: 'Sabotage',
	spy: 'Spy',
	reverse: 'Reverse',
	jackpot: 'Jackpot',
	embargo: 'Embargo',
	shield: 'Shield',
	'back-up': 'Back-Up',
};

export const CONFIG = {
	/** 1.1 */
	minPlayers: 2,
	maxPlayers: 5,

	/** Player colours in seat order (AGENTS.md). */
	playerColours: ['#BAE5B7', '#F2A160', '#E5B4C7', '#D9153B', '#4DC6BF'],

	/** 1.4: each category is 18% likely, a wildcard 10% (5 × 18% + 10% = 100%). */
	categoryChance: 0.18,
	wildcardChance: 0.1,

	/** 2.1 step 4 and section 10: seconds to name a person. */
	answerSeconds: 30,
	answerSecondsOptions: [20, 30, 45],

	/** 5 and section 10: Slow-paced time limit. "Any length"; the hot-seat setup allows 1 to 600 minutes. */
	timeLimitMinutes: 60,
	timeLimitMinutesMin: 1,
	timeLimitMinutesMax: 600,

	/** 7.1 and 11: nobody can attack until every player has had this many turns. */
	peaceTurnsPerPlayer: 4,

	/** 3.4 and 11: Friends & Family voting time. */
	friendsFamilyVoteSeconds: 10,
	/**
	 * Online rooms until Phase 5: the other players vote on every answer, with this
	 * timer (a missing vote counts as yes). Same as the Friends & Family vote.
	 */
	voteSeconds: 10,
	/**
	 * Online rooms: if the automatic name check (Wikidata) hasn't answered after
	 * this many seconds, the table votes instead, so the game never gets stuck.
	 */
	checkSeconds: 15,

	/** Online rooms: room codes are this long (1.2). */
	roomCodeLength: 5,

	/** 2.3 and 11: no hand limit. */
	handLimit: Infinity,

	/** 11: attack cost and reparations with Fame (Phase 7). */
	attackCostFame: 3,
	reparationsFame: 3,

	/** 5.3: countries marked with a star are worth this many points. */
	starredPoints: 2,
	/** 5.3: bonus for owning a whole continent. */
	continentBonus: {
		oceania: 2,
		'south-america': 3,
		'north-america': 4,
		africa: 5,
		europe: 5,
		asia: 6,
	},
} as const;

export type Continent = keyof typeof CONFIG.continentBonus;

/**
 * 5.3: the starred (2-point) countries and each country's continent.
 * Empty until the owner provides the lists: until then every country is worth
 * 1 point and there are no continent bonuses.
 */
export const STARRED_COUNTRIES: readonly string[] = [];
export const CONTINENT_OF: Readonly<Record<string, Continent>> = {};
