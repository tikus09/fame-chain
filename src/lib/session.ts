// Log-in sessions, stored in D1.
//
// Logging in creates a random token. The visitor's browser keeps the token in
// a cookie; the database keeps only its SHA-256 (the session id). Each request
// hashes the cookie's token and looks that id up.
//
// Every function takes the database as its first argument, so the tests can
// pass in a local SQLite database instead (tests/helpers/d1.ts).

/** Name of the cookie that holds the session token. */
export const SESSION_COOKIE = 'fc_session';
/** A session lasts this long after it was last renewed. */
export const SESSION_DAYS = 30;
/** Renew (push back the expiry) at most once a day, to save database writes. */
export const RENEW_AFTER_DAYS = 1;

const DAY_MS = 24 * 60 * 60 * 1000;
export const SESSION_MS = SESSION_DAYS * DAY_MS;

export interface SessionUser {
	id: string;
	email: string;
	displayName: string;
	createdAt: Date;
}

export interface Session {
	id: string;
	userId: string;
	expiresAt: Date;
}

/** A new random token for the cookie: 32 random bytes, as URL-safe base64. */
export function generateToken(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(32));
	return btoa(String.fromCharCode(...bytes))
		.replace(/\+/g, '-')
		.replace(/\//g, '_')
		.replace(/=+$/, '');
}

/** The session id stored in D1 for a token: its SHA-256, as hex. */
export async function sessionIdFromToken(token: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Starts a session for a user. Returns the token to put in the cookie. */
export async function createSession(
	db: D1Database,
	userId: string,
	now = Date.now(),
): Promise<{ token: string; session: Session }> {
	const token = generateToken();
	const id = await sessionIdFromToken(token);
	const expiresAt = now + SESSION_MS;
	await db
		.prepare('INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
		.bind(id, userId, expiresAt, now)
		.run();
	return { token, session: { id, userId, expiresAt: new Date(expiresAt) } };
}

interface SessionRow {
	id: string;
	user_id: string;
	expires_at: number;
	email: string;
	display_name: string;
	created_at: number;
}

/**
 * Who a cookie's token belongs to, or null if the session doesn't exist or has
 * expired (an expired one is deleted). A session last renewed more than a day
 * ago is renewed now: `renewed` is true, and the caller should send the cookie
 * again with the new expiry.
 */
export async function validateSession(
	db: D1Database,
	token: string | undefined,
	now = Date.now(),
): Promise<{ user: SessionUser; session: Session; renewed: boolean } | null> {
	if (!token) return null;
	const id = await sessionIdFromToken(token);
	const row = await db
		.prepare(
			`SELECT s.id, s.user_id, s.expires_at, u.email, u.display_name, u.created_at
			 FROM sessions s JOIN users u ON u.id = s.user_id
			 WHERE s.id = ?`,
		)
		.bind(id)
		.first<SessionRow>();
	if (!row) return null;

	if (row.expires_at <= now) {
		await deleteSession(db, id);
		return null;
	}

	let expiresAt = row.expires_at;
	let renewed = false;
	// The expiry is always "last renewal + 30 days", so this is the time since the last renewal.
	const lastRenewed = expiresAt - SESSION_MS;
	if (now - lastRenewed >= RENEW_AFTER_DAYS * DAY_MS) {
		expiresAt = now + SESSION_MS;
		await db.prepare('UPDATE sessions SET expires_at = ? WHERE id = ?').bind(expiresAt, id).run();
		renewed = true;
	}

	return {
		user: {
			id: row.user_id,
			email: row.email,
			displayName: row.display_name,
			createdAt: new Date(row.created_at),
		},
		session: { id: row.id, userId: row.user_id, expiresAt: new Date(expiresAt) },
		renewed,
	};
}

/** Logs one session out. */
export async function deleteSession(db: D1Database, sessionId: string): Promise<void> {
	await db.prepare('DELETE FROM sessions WHERE id = ?').bind(sessionId).run();
}

/** Logs a user out everywhere (for example after a password change, later). */
export async function deleteUserSessions(db: D1Database, userId: string): Promise<void> {
	await db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId).run();
}
