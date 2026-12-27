// The rules for the automatic name check (rulebook section 3), in one place
// you can edit. Everything here is plain data: Wikidata IDs ("Q…") with their
// English names next to them, so you can look them up at https://www.wikidata.org/wiki/Q15180.
//
// How a name is checked (shared/wikidata.ts does the work):
//   1. Real or fictional: a real person must be a "human" (Q5). A fictional
//      character must be a kind of "fictional character" (Q95074).
//   2. Country: the person's countries (NATIONALITY below) must include the
//      country the player picked. Several countries: they fit all of them.
//   3. Category: one of the person's occupations must be a kind of one of the
//      category's occupations (CATEGORIES below). Several jobs: they fit all.
//   If Wikidata has no data to decide with, the table votes instead.
import type { Category } from './config';

// ---------------------------------------------------------------------------
// Which kinds of nationality count (rulebook 3.5)
// ---------------------------------------------------------------------------

export const NATIONALITY = {
	/** Country of citizenship (Wikidata P27). */
	citizenship: true,
	/** 3.5 "born there": the country their birthplace is in today (P19 → P17). */
	birthplace: true,
	/** 3.5 "represented it (for example in a national team)": country for sport (P1532). */
	countryForSport: true,
	/**
	 * Fictional characters (3.5): their citizenship in the story (P27), and the
	 * real countries their story is set in: the narrative location (P840) of the
	 * character or their fictional universe (P1080), plus any country that at
	 * least `fictionalWorksNeeded` of their works (P1441) are set in. The country
	 * where a work was made never counts. A character whose story is only set in
	 * made-up places counts for no country.
	 */
	fictionalStoryPlace: true,
	/**
	 * How many of a character's works must be set in a country for it to count
	 * (one odd crossover or game isn't enough: Spider-Man is from the USA, not Nepal).
	 * The same goes for a UK citizen's nation: London in 2+ works → England, otherwise all four.
	 */
	fictionalWorksNeeded: 2,
};

/** The reason shown when a fictional character belongs to no real country. */
export const FICTIONAL_WORLD_REASON = 'From a fictional world, no real country';

// ---------------------------------------------------------------------------
// Old countries → today's countries
// ---------------------------------------------------------------------------

/**
 * A citizenship of an old country counts for today's countries listed here.
 * If the person was born in one of them, only that one counts (a Soviet citizen
 * born in Kyiv is from Ukraine); otherwise all of them count.
 * "UK" means the four UK nations, decided by birthplace (see below).
 */
export const HISTORICAL_COUNTRIES: Record<string, { name: string; today: string[] | 'UK' }> = {
	Q15180: { name: 'Soviet Union', today: ['RUS', 'UKR', 'BLR', 'MDA', 'EST', 'LVA', 'LTU', 'GEO', 'ARM', 'AZE', 'KAZ', 'UZB', 'TKM', 'KGZ', 'TJK'] },
	Q34266: { name: 'Russian Empire', today: ['RUS', 'UKR', 'BLR', 'MDA', 'EST', 'LVA', 'LTU', 'FIN', 'POL', 'GEO', 'ARM', 'AZE', 'KAZ', 'UZB', 'TKM', 'KGZ', 'TJK'] },
	Q36704: { name: 'Yugoslavia', today: ['SRB', 'HRV', 'SVN', 'BIH', 'MNE', 'MKD', 'XKX'] },
	Q37024: { name: 'Serbia and Montenegro', today: ['SRB', 'MNE', 'XKX'] },
	Q33946: { name: 'Czechoslovakia', today: ['CZE', 'SVK'] },
	Q12560: { name: 'Ottoman Empire', today: ['TUR', 'GRC', 'BGR', 'SRB', 'BIH', 'MKD', 'ALB', 'MNE', 'XKX', 'CYP', 'SYR', 'LBN', 'ISR', 'PSE', 'JOR', 'IRQ', 'SAU', 'EGY', 'LBY'] },
	Q28513: { name: 'Austria-Hungary', today: ['AUT', 'HUN', 'CZE', 'SVK', 'SVN', 'HRV', 'BIH', 'POL', 'UKR', 'ROU', 'ITA', 'SRB', 'MNE'] },
	Q43287: { name: 'German Empire', today: ['DEU', 'POL'] },
	Q27306: { name: 'Kingdom of Prussia', today: ['DEU', 'POL'] },
	Q41304: { name: 'Weimar Republic', today: ['DEU'] },
	Q7318: { name: 'Nazi Germany', today: ['DEU'] },
	Q16957: { name: 'East Germany', today: ['DEU'] },
	Q713750: { name: 'West Germany', today: ['DEU'] },
	Q172579: { name: 'Kingdom of Italy', today: ['ITA'] },
	Q129286: { name: 'British Raj', today: ['IND', 'PAK', 'BGD', 'MMR'] },
	Q8733: { name: 'Qing dynasty', today: ['CHN'] },
	Q13426199: { name: 'Republic of China (1912–1949)', today: ['CHN', 'TWN'] },
	Q193714: { name: 'Mandatory Palestine', today: ['ISR', 'PSE'] },
	Q29999: { name: 'Kingdom of the Netherlands', today: ['NLD'] },
	Q756617: { name: 'Kingdom of Denmark', today: ['DNK'] },
	Q161885: { name: 'Kingdom of Great Britain', today: 'UK' },
	Q174193: { name: 'United Kingdom of Great Britain and Ireland', today: 'UK' },
	Q179876: { name: 'Kingdom of England', today: ['ENG'] },
	Q230791: { name: 'Kingdom of Scotland', today: ['SCT'] },
};

// ---------------------------------------------------------------------------
// The United Kingdom
// ---------------------------------------------------------------------------

/** The UK itself (Q145, ISO "GBR"). Its citizens are placed by birthplace. */
export const UNITED_KINGDOM = 'Q145';

/**
 * A UK citizen born in one of these counts for that nation only. A UK citizen
 * born outside the UK (or with no known birthplace) counts for all four.
 */
export const UK_NATIONS: Record<string, string> = {
	Q21: 'ENG', // England
	Q22: 'SCT', // Scotland
	Q25: 'WLS', // Wales
	Q26: 'NIR', // Northern Ireland
};

// ---------------------------------------------------------------------------
// Countries Wikidata gives without a usable ISO code
// ---------------------------------------------------------------------------

/** Wikidata ID → our country code, for countries whose ISO code is missing or different. */
export const COUNTRY_BY_QID: Record<string, string> = {
	...UK_NATIONS, // e.g. "country for sport: Wales" (Gareth Bale)
	Q1246: 'XKX', // Kosovo
	Q865: 'TWN', // Taiwan
	Q219060: 'PSE', // State of Palestine
	Q237: 'VAT', // Vatican City
};

/** ISO codes of territories → the country they belong to (rulebook 4.5). */
export const TERRITORY_ISO: Record<string, string[]> = {
	HKG: ['CHN'], // Hong Kong
	MAC: ['CHN'], // Macau
	PRI: ['USA'], // Puerto Rico
	GUM: ['USA'], // Guam
	VIR: ['USA'], // US Virgin Islands
	ASM: ['USA'], // American Samoa
	MNP: ['USA'], // Northern Mariana Islands
	GRL: ['DNK'], // Greenland
	FRO: ['DNK'], // Faroe Islands
	ABW: ['NLD'], // Aruba
	CUW: ['NLD'], // Curaçao
	SXM: ['NLD'], // Sint Maarten
	BES: ['NLD'], // Caribbean Netherlands
	GUF: ['FRA'], // French Guiana
	GLP: ['FRA'], // Guadeloupe
	MTQ: ['FRA'], // Martinique
	REU: ['FRA'], // Réunion
	MYT: ['FRA'], // Mayotte
	NCL: ['FRA'], // New Caledonia
	PYF: ['FRA'], // French Polynesia
	WLF: ['FRA'], // Wallis and Futuna
	SPM: ['FRA'], // Saint Pierre and Miquelon
	MAF: ['FRA'], // Saint Martin
	BLM: ['FRA'], // Saint Barthélemy
	GIB: ['ENG'], // Gibraltar (UK territories belong to England, 4.5)
	FLK: ['ENG'], // Falkland Islands
	BMU: ['ENG'], // Bermuda
	CYM: ['ENG'], // Cayman Islands
	VGB: ['ENG'], // British Virgin Islands
	AIA: ['ENG'], // Anguilla
	MSR: ['ENG'], // Montserrat
	TCA: ['ENG'], // Turks and Caicos
	SHN: ['ENG'], // Saint Helena
	CXR: ['AUS'], // Christmas Island
	NFK: ['AUS'], // Norfolk Island
	TKL: ['NZL'], // Tokelau
	COK: ['NZL'], // Cook Islands
	NIU: ['NZL'], // Niue
};

// ---------------------------------------------------------------------------
// Real and fictional
// ---------------------------------------------------------------------------

export const HUMAN = 'Q5';
/** Anything that is a kind of this (literary character, film character, fictional human…) is fictional. */
export const FICTIONAL_CHARACTER = 'Q95074';

// ---------------------------------------------------------------------------
// Categories (rulebook 1.3 and 3.1)
// ---------------------------------------------------------------------------

export interface CategoryRule {
	/** What the category means, in words (shown in "Not one of the …" messages). */
	label: string;
	/** A person fits if one of their occupations (P106) is one of these, or a kind of one. */
	occupations: Record<string, string>;
	/** Athletes: having a sport (P641) also counts. */
	sportCounts?: boolean;
	/** History & Science: anyone who died before this year counts as a historical figure. */
	historicalBefore?: number;
}

export const CATEGORIES: Record<Exclude<Category, 'friends-family' | 'fictional'>, CategoryRule> = {
	athletes: {
		label: 'sportsperson',
		occupations: {
			Q2066131: 'athlete',
			Q50995749: 'sportsperson',
		},
		sportCounts: true,
	},
	'history-science': {
		label: 'historical figure, scientist or inventor',
		occupations: {
			Q901: 'scientist',
			Q205375: 'inventor',
			Q81096: 'engineer',
			Q39631: 'physician',
			Q170790: 'mathematician',
			Q4964182: 'philosopher',
			Q201788: 'historian',
			Q11900058: 'explorer',
			Q11631: 'astronaut',
			Q82955: 'politician',
			Q372436: 'statesperson',
			Q193391: 'diplomat',
			Q116: 'monarch',
			Q1097498: 'ruler',
			Q47064: 'military personnel',
			Q15995642: 'religious leader',
			Q3242115: 'revolutionary',
			Q15253558: 'activist',
		},
		historicalBefore: 1900,
	},
	celebrities: {
		label: 'actor, musician, influencer or other famous person',
		occupations: {
			Q33999: 'actor',
			Q639669: 'musician',
			Q177220: 'singer',
			Q36834: 'composer',
			Q2252262: 'rapper',
			Q130857: 'disc jockey',
			Q947873: 'television presenter',
			Q17125263: 'YouTuber',
			Q2906862: 'influencer',
			Q4610556: 'model',
			Q245068: 'comedian',
			Q2526255: 'film director',
			Q3282637: 'film producer',
			Q5716684: 'dancer',
			Q36180: 'writer',
			Q483501: 'artist',
			Q1930187: 'journalist',
			Q43845: 'businessperson',
		},
	},
};

