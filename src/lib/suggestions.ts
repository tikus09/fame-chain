// "Suggest a person" (rulebook 3.6) and the "extra people" the owner approves.
// Approved people are checked before Wikipedia (src/server/room-object.ts), so
// someone missing from Wikidata is accepted in future games.
//
// Every function takes the database first, so the tests can use a local SQLite one.
import map from '../../public/assets/map/countries.json';
import { CATEGORIES, CATEGORY_NAMES, type Category } from '../../shared/config';
import { normalizeName } from '../../shared/engine';
import type { Candidate } from '../../shared/wikidata';

/** Categories you can suggest someone for (Friends & Family is always a vote). */
export const SUGGESTABLE: Category[] = CATEGORIES.filter((c) => c !== 'friends-family');
const COUNTRY_NAMES: Record<string, string> = Object.fromEntries(map.countries.map((c) => [c.code, c.name]));

export interface SuggestionInput {
	name: string;
	country: string;
	category: string;
	note?: string;
}

export interface Suggestion {
	id: number;
	userId: string;
	userName: string;
	name: string;
	country: string;
	category: Category;
	note: string | null;
	status: 'pending' | 'approved' | 'rejected';
	createdAt: number;
	reviewedAt: number | null;
}

export interface ExtraPerson {
	id: number;
	name: string;
	country: string;
	category: Category;
	note: string | null;
}

/** What's wrong with a suggestion, or null if it's fine. */
export function suggestionProblem(input: SuggestionInput): string | null {
	const name = input.name?.trim() ?? '';
	if (name.length === 0) return 'Enter the person’s name.';
	if (name.length > 100) return 'The name is too long.';
	if (!(input.country in COUNTRY_NAMES)) return 'Pick a country from the list.';
	if (!SUGGESTABLE.includes(input.category as Category)) return 'Pick a category from the list.';
	if ((input.note ?? '').length > 500) return 'The note is too long (500 characters at most).';
	return null;
}

export async function createSuggestion(db: D1Database, userId: string, input: SuggestionInput, now = Date.now()): Promise<{ id?: number; error?: string }> {
	const problem = suggestionProblem(input);
	if (problem) return { error: problem };
	const note = input.note?.trim() || null;
	const result = await db
		.prepare('INSERT INTO suggestions (user_id, name, country, category, note, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id')
		.bind(userId, input.name.trim(), input.country, input.category, note, now)
		.first<{ id: number }>();
	return { id: result!.id };
}

interface SuggestionRow {
	id: number;
	user_id: string;
	display_name: string | null;
	name: string;
	country: string;
	category: Category;
	note: string | null;
	status: Suggestion['status'];
	created_at: number;
	reviewed_at: number | null;
}

/** Suggestions with this status, newest first. */
export async function listSuggestions(db: D1Database, status: Suggestion['status'], limit = 100): Promise<Suggestion[]> {
	const { results } = await db
		.prepare(
			`SELECT s.*, u.display_name FROM suggestions s LEFT JOIN users u ON u.id = s.user_id
			 WHERE s.status = ? ORDER BY ${status === 'pending' ? 's.created_at ASC' : 's.reviewed_at DESC'} LIMIT ?`,
		)
		.bind(status, limit)
		.all<SuggestionRow>();
	return results.map((r) => ({
		id: r.id,
		userId: r.user_id,
		userName: r.display_name ?? 'Someone',
		name: r.name,
		country: r.country,
		category: r.category,
		note: r.note,
		status: r.status,
		createdAt: r.created_at,
		reviewedAt: r.reviewed_at,
	}));
}

/**
 * The owner approves or rejects a pending suggestion. Approving adds the person
 * to extra_people, so they're accepted from now on.
 */
export async function reviewSuggestion(db: D1Database, id: number, approve: boolean, now = Date.now()): Promise<{ error?: string }> {
	const row = await db.prepare('SELECT * FROM suggestions WHERE id = ?').bind(id).first<SuggestionRow>();
	if (!row) return { error: 'That suggestion doesn’t exist.' };
	if (row.status !== 'pending') return { error: 'That suggestion has already been reviewed.' };
	const statements = [
		db.prepare('UPDATE suggestions SET status = ?, reviewed_at = ? WHERE id = ?').bind(approve ? 'approved' : 'rejected', now, id),
	];
	if (approve) {
		statements.push(
			db
				.prepare('INSERT INTO extra_people (name, name_key, country, category, note, suggestion_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
				.bind(row.name, normalizeName(row.name), row.country, row.category, row.note, id, now),
		);
	}
	await db.batch(statements);
	return {};
}

// ---------- Extra people in the game ----------

/** Extra people whose name contains what the player typed, as search results (checked before Wikipedia). */
export async function searchExtraPeople(db: D1Database, query: string, limit = 3): Promise<Candidate[]> {
	const key = normalizeName(query);
	if (key.length < 2) return [];
	const { results } = await db
		.prepare("SELECT id, name, country, category FROM extra_people WHERE name_key LIKE ? ESCAPE '\\' ORDER BY length(name_key) LIMIT ?")
		.bind(`%${key.replace(/[\\%_]/g, (c) => `\\${c}`)}%`, limit)
		.all<{ id: number; name: string; country: string; category: Category }>();
	return results.map((r) => ({
		id: `extra:${r.id}`,
		label: r.name,
		description: `${COUNTRY_NAMES[r.country] ?? r.country} · ${CATEGORY_NAMES[r.category]} (added by the game’s owner)`,
	}));
}

export async function getExtraPerson(db: D1Database, id: number): Promise<ExtraPerson | null> {
	return db.prepare('SELECT id, name, country, category, note FROM extra_people WHERE id = ?').bind(id).first<ExtraPerson>();
}

/** The check for an approved extra person: the country and category they were added with. */
export function judgeExtraPerson(person: ExtraPerson, country: string, category: Category): { decided: true; accepted: boolean; reason: string } {
	const countryName = COUNTRY_NAMES[country] ?? country;
	if (person.country !== country) {
		return { decided: true, accepted: false, reason: `Not from ${countryName} (added for ${COUNTRY_NAMES[person.country] ?? person.country})` };
	}
	if (person.category !== category) {
		return { decided: true, accepted: false, reason: `Added as ${CATEGORY_NAMES[person.category]}, not ${CATEGORY_NAMES[category]}` };
	}
	return { decided: true, accepted: true, reason: `${person.name}: ${countryName}, ${CATEGORY_NAMES[category]} (added by the game’s owner)` };
}
