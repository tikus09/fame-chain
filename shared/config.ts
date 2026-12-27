// Every tunable number in the game, in one place (AGENTS.md).
// Section numbers refer to docs/GAME_RULES.md.
import countryData from '../public/assets/map/countries.json';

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

/** Each wildcard's kind and what it does (rulebook 6.2 and 6.4), shown on the card in your hand. */
export const WILDCARD_TEXT: Record<WildcardId, { kind: string; text: string }> = {
	knowitall: { kind: 'Changes your turn', text: 'Don’t draw a card. Name a person from any category you choose.' },
	passport: { kind: 'Changes your turn', text: 'Claim a free country anywhere on the map. It starts a new part of your empire.' },
	'double-trouble': { kind: 'Changes your turn', text: 'Draw twice and claim two countries this turn, one after the other.' },
	attack: { kind: 'Replaces your turn', text: 'Challenge a country another player owns to a duel.' },
	navy: { kind: 'Replaces your turn', text: 'Challenge a country another player owns to a duel, even one that doesn’t border yours.' },
	revolution: {
		kind: 'Replaces your turn',
		text: 'Pick a country another player owns. The owner has 15 seconds to name a new person from it, or it becomes free. If it does, you can claim it straight away by naming any person from it.',
	},
	swap: { kind: 'Replaces your turn', text: 'Pick a country another player owns and draw a card. Name a person from it, then the two of you trade that country for one of yours.' },
	'open-season': {
		kind: 'Replaces your turn',
		text: 'A random free country is shown. All players race to name a person from it (any category). The first accepted answer wins it.',
	},
	betrayal: { kind: 'Replaces your turn', text: 'End your alliance and immediately duel your former ally for one of their countries, with +15 seconds per answer.' },
	alliance: { kind: 'Then play normally', text: 'Offer an alliance to another player.' },
	fortress: { kind: 'Then play normally', text: 'Pick one of your countries. It can’t be attacked, revolted or swapped for 3 rounds.' },
	sabotage: { kind: 'Then play normally', text: 'You choose the category and the country for the next player’s turn.' },
	spy: { kind: 'Then play normally', text: 'Look at the next 3 cards and put them back in any order.' },
	reverse: { kind: 'Then play normally', text: 'Turn order changes direction.' },
	jackpot: { kind: 'Then play normally', text: 'Get 5 Fame.' },
	embargo: { kind: 'Then play normally', text: 'Pick a player. They get no Fame next round.' },
	shield: { kind: 'Anytime', text: 'When one of your countries is attacked, revolted or swapped, cancel it.' },
	'back-up': {
		kind: 'Anytime',
		text: 'When another player fails to claim a country, you get one try at the same country with the same category, even if it isn’t next to your countries.',
	},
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
	/**
	 * Online rooms: the answer timer is paused while the server searches for
	 * people. If the search is lost (the server restarted), it starts again by itself after this.
	 */
	searchPauseMaxSeconds: 30,

	/**
	 * 6.4 Back-Up: after every failed claim, everyone sees a pause this long (also
	 * when nobody holds Back-Up, so it doesn't give away who does). The first player
	 * with Back-Up to play it gets one try at that country.
	 */
	backUpSeconds: 6,

	/** 6.4 Shield: when Revolution or Swap targets a country, everyone sees a pause this long (the owner may play Shield). */
	shieldSeconds: 6,
	/** 6.4 Revolution: the owner has this long to name a new person from their country. */
	revolutionSeconds: 15,
	/** 6.4 Fortress: a protected country stays protected until the start of its owner's turn this many turns later. */
	fortressRounds: 3,
	/** 6.4 Spy: how many upcoming cards you see. */
	spyCards: 3,

	/**
	 * Test mode (host setting): everyone starts with one of each wildcard and some Fame,
	 * and there's no peace period. Set to false to hide the setting.
	 */
	testModeAvailable: true,
	/** Test mode: everyone starts with this much Fame, so the shop can be tried straight away. */
	testModeFame: 50,

	/** Online rooms: room codes are this long (1.2). */
	roomCodeLength: 5,

	/** 2.3 and 11: no hand limit. */
	handLimit: Infinity,

	/** 8.1: the player offered an alliance has this long to accept (no answer counts as a refusal). */
	allianceOfferSeconds: 20,
	/** 8.3 and 11: allies whose empires together form a connected chain this long share the win (checked when the time runs out). */
	allianceWinChain: 15,
	/** 6.4 Betrayal: the duel with your former ally gives this many more seconds per answer (both players). */
	betrayalExtraSeconds: 15,
	/** 7.6 and 11 Blitz (room setting): the attacker names one person per checkable category in this many seconds. */
	blitzSeconds: 60,
	/** 7.6 Blitz: each defence level (and Reinforcements) takes this many seconds off the attacker's clock… */
	blitzSecondsPerDefence: 10,
	/** …but the attacker always gets at least this many (before Veterans). */
	blitzMinSeconds: 20,
	/** 7.6 Blitz: the categories to name, one person each. Friends & Family can't be checked automatically, so it isn't one. */
	blitzCategories: ['athletes', 'history-science', 'celebrities', 'fictional'] as Category[],

	/** 9.4 and 11: an attack paid with Fame costs this much (the Attack and Navy wildcards make it free). */
	attackCostFame: 3,
	/** 7.5 and 11: the defender wins: the attacker pays them this much (or all their Fame if they have less). */
	reparationsFame: 3,
	/** 7.4 and 11: seconds for each answer in a duel. */
	duelSeconds: 15,
	/** 9.3: army upgrades. Veterans, Scouts and Blitzkrieg are bought in that order; Navy any time. */
	upgradePrices: {
		veterans: 8,
		scouts: 12,
		blitzkrieg: 18,
		navy: 10,
	},
	/** 9.3 Veterans: this many more seconds per answer in duels you start. */
	veteransSeconds: 5,
	/** 9.3 Scouts: when you attack, draw this many categories and pick one. */
	scoutsCategories: 2,
	/** 9.3 Scouts: seconds to pick the category (then the first one is used). */
	scoutsSeconds: 15,
	/** 9.3: attacks per turn (Blitzkrieg: more). */
	attacksPerTurn: 1,
	blitzkriegAttacksPerTurn: 2,
	/** 9.5: defences, built one level at a time on one country. The price is for that level. */
	defencePrices: {
		wall: 4,
		fort: 6,
		castle: 10,
	},
	/** 9.5 Castle: attacking it costs this much Fame extra (also with the Attack or Navy wildcard). */
	castleAttackExtra: 3,
	/** 9.5 Reinforcements: bought by the defender during a duel, once per duel, for 1 extra skip. */
	reinforcementsFame: 2,

	/** Section 9: the modes with Fame and the shop (Fast-paced has none). */
	fameModes: ['slow', 'infinite'] as readonly string[],
	/** 9.2: Fame income, collected at the start of each of your turns (continents: continentBonus below). */
	fameIncome: {
		perCountry: 1,
		/** Each country in your chain (largest connected group) earns this much more. */
		perChainCountry: 1,
		perAttackWon: 2,
		perDefenceWon: 2,
	},
	/** 9.7: you lost all your countries: this much Fame on your next turn. */
	lostAllFame: 5,
	/** 6.4 Jackpot: get this much Fame. */
	jackpotFame: 5,

	/** 9.6: shop prices in Fame. */
	shopPrices: {
		wildcard: 5,
		're-roll': 2,
		'extra-time': 1,
	},
	/** 9.6 Extra time: seconds added to this turn's answer (once per answer). */
	extraTimeSeconds: 15,
	/** 4.8 Passage: each accepted offer lets you cross that neighbour's countries for this many of your turns (this one included). */
	passageTurns: 2,
	/** 4.8 Passage and Buy-out: the neighbour has this long to accept (no answer counts as a refusal). */
	offerSeconds: 20,
	/** 4.8: at most this many Passage and Buy-out offers per turn, so nobody can stall the game. */
	maxOffersPerTurn: 3,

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

/** 5.3: the continents' names, for the score breakdown. */
export const CONTINENT_NAMES: Record<Continent, string> = {
	oceania: 'Oceania',
	'south-america': 'South America',
	'north-america': 'North America',
	africa: 'Africa',
	europe: 'Europe',
	asia: 'Asia',
};

/**
 * 5.3: the starred (2-point) countries and each country's continent, read from
 * public/assets/map/countries.json (each country's "starred" and "continent").
 */
export const STARRED_COUNTRIES: readonly string[] = countryData.countries.filter((c) => c.starred === true).map((c) => c.code);
export const CONTINENT_OF: Readonly<Record<string, Continent>> = Object.fromEntries(
	countryData.countries.filter((c) => c.continent in CONFIG.continentBonus).map((c) => [c.code, c.continent as Continent]),
);
