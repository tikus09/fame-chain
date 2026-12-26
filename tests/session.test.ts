import { beforeEach, describe, expect, it } from 'vitest';
import {
	createSession,
	deleteSession,
	deleteUserSessions,
	generateToken,
	SESSION_MS,
	sessionIdFromToken,
	validateSession,
} from '../src/lib/session';
import { createTestDb } from './helpers/d1';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.UTC(2026, 0, 1);

let db: D1Database;
let sqlite: ReturnType<typeof createTestDb>['sqlite'];

function addUser(id: string, displayName = 'Anna') {
	sqlite
		.prepare(
			'INSERT INTO users (id, email, display_name, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
		)
		.run(id, `${id}@example.com`, displayName, 'x', T0, T0);
}

const sessionCount = () => (sqlite.prepare('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }).n;

beforeEach(() => {
	({ db, sqlite } = createTestDb());
	addUser('u1', 'Anna');
	addUser('u2', 'Ben');
});

describe('tokens', () => {
	it('are long, random and safe to put in a cookie', () => {
		const a = generateToken();
		expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/); // 32 bytes as base64url
		expect(generateToken()).not.toBe(a);
	});

	it('are stored only as their SHA-256', async () => {
		const { token, session } = await createSession(db, 'u1', T0);
		expect(session.id).toBe(await sessionIdFromToken(token));
		expect(session.id).toMatch(/^[0-9a-f]{64}$/);
		const stored = sqlite.prepare('SELECT id FROM sessions').all() as { id: string }[];
		expect(stored.map((r) => r.id)).toEqual([session.id]);
		expect(JSON.stringify(stored)).not.toContain(token);
	});
});

describe('validateSession', () => {
	it('finds the user for a valid token', async () => {
		const { token } = await createSession(db, 'u1', T0);
		const result = await validateSession(db, token, T0 + HOUR);
		expect(result?.user).toEqual({
			id: 'u1',
			email: 'u1@example.com',
			displayName: 'Anna',
			createdAt: new Date(T0),
		});
		expect(result?.session.expiresAt).toEqual(new Date(T0 + SESSION_MS));
		expect(result?.renewed).toBe(false);
	});

	it('returns null for a missing, empty or unknown token', async () => {
		await createSession(db, 'u1', T0);
		expect(await validateSession(db, undefined, T0)).toBeNull();
		expect(await validateSession(db, '', T0)).toBeNull();
		expect(await validateSession(db, generateToken(), T0)).toBeNull();
	});

	it('gives each user their own session', async () => {
		const anna = await createSession(db, 'u1', T0);
		const ben = await createSession(db, 'u2', T0);
		expect((await validateSession(db, anna.token, T0))?.user.displayName).toBe('Anna');
		expect((await validateSession(db, ben.token, T0))?.user.displayName).toBe('Ben');
	});

	it('expires after 30 days without use, and deletes the old session', async () => {
		const { token } = await createSession(db, 'u1', T0);
		expect(await validateSession(db, token, T0 + SESSION_MS - 1)).not.toBeNull();
		// (that visit renewed it, so make a fresh one to test the expiry exactly)
		const fresh = await createSession(db, 'u2', T0);
		expect(await validateSession(db, fresh.token, T0 + SESSION_MS)).toBeNull();
		expect(sessionCount()).toBe(1);
	});

	it('renews at most once a day while the player keeps visiting', async () => {
		const { token } = await createSession(db, 'u1', T0);

		const sameDay = await validateSession(db, token, T0 + 23 * HOUR);
		expect(sameDay?.renewed).toBe(false);
		expect(sameDay?.session.expiresAt).toEqual(new Date(T0 + SESSION_MS));

		const nextDay = await validateSession(db, token, T0 + DAY);
		expect(nextDay?.renewed).toBe(true);
		expect(nextDay?.session.expiresAt).toEqual(new Date(T0 + DAY + SESSION_MS));

		// The renewal was saved: 31 days after the start the session still works.
		expect(await validateSession(db, token, T0 + SESSION_MS + DAY / 2)).not.toBeNull();
	});
});

describe('logging out', () => {
	it('deleteSession ends one session only', async () => {
		const phone = await createSession(db, 'u1', T0);
		const laptop = await createSession(db, 'u1', T0);
		await deleteSession(db, phone.session.id);
		expect(await validateSession(db, phone.token, T0)).toBeNull();
		expect(await validateSession(db, laptop.token, T0)).not.toBeNull();
	});

	it('deleteUserSessions ends all of one user’s sessions', async () => {
		const a = await createSession(db, 'u1', T0);
		const b = await createSession(db, 'u1', T0);
		const other = await createSession(db, 'u2', T0);
		await deleteUserSessions(db, 'u1');
		expect(await validateSession(db, a.token, T0)).toBeNull();
		expect(await validateSession(db, b.token, T0)).toBeNull();
		expect(await validateSession(db, other.token, T0)).not.toBeNull();
	});

	it('sessions disappear with their user', async () => {
		await createSession(db, 'u1', T0);
		sqlite.prepare('DELETE FROM users WHERE id = ?').run('u1');
		expect(sessionCount()).toBe(0);
	});
});
