// Accounts: signing up, logging in and changing the display name.
// Like session.ts, every function takes the database first, so tests can use
// a local SQLite database.
import { hashPassword, needsRehash, passwordProblem, verifyPassword } from './password';

export const DISPLAY_NAME_MAX = 20;
export const EMAIL_MAX = 254;

/** Emails are stored trimmed and in small letters, so "Anna@X.com" and "anna@x.com" are one account. */
export function normalizeEmail(email: string): string {
	return email.trim().toLowerCase();
}

/** Display names: extra spaces removed ("  Anna   B " becomes "Anna B"). */
export function normalizeDisplayName(name: string): string {
	return name.normalize('NFC').trim().replace(/\s+/g, ' ');
}

/** What's wrong with an email, or null if it looks fine. (Already normalized.) */
export function emailProblem(email: string): string | null {
	if (email.length > EMAIL_MAX || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
		return 'Enter a valid email address.';
	}
	return null;
}

/** What's wrong with a display name, or null if it's fine. (Already normalized.) */
export function displayNameProblem(name: string): string | null {
	if (name.length === 0) return 'Enter a display name.';
	// Count characters as people see them (an emoji counts as one).
	if ([...name].length > DISPLAY_NAME_MAX) return `Use at most ${DISPLAY_NAME_MAX} characters.`;
	// Control characters (invisible, can break the layout).
	if (/\p{Cc}/u.test(name)) return 'Use letters, numbers, spaces and punctuation only.';
	return null;
}

export type AuthResult =
	| { ok: true; userId: string }
	| { ok: false; field?: 'email' | 'displayName' | 'password'; message: string };

/** Creates an account. Checks every field; the email must not be in use. */
export async function signUp(
	db: D1Database,
	input: { email: string; displayName: string; password: string },
	now = Date.now(),
): Promise<AuthResult> {
	const email = normalizeEmail(input.email);
	const displayName = normalizeDisplayName(input.displayName);

	const emailError = emailProblem(email);
	if (emailError) return { ok: false, field: 'email', message: emailError };
	const nameError = displayNameProblem(displayName);
	if (nameError) return { ok: false, field: 'displayName', message: nameError };
	const passwordError = passwordProblem(input.password);
	if (passwordError) return { ok: false, field: 'password', message: passwordError };

	const taken = await db.prepare('SELECT 1 FROM users WHERE email = ?').bind(email).first();
	if (taken) return { ok: false, field: 'email', message: 'There is already an account with this email. Log in instead.' };

	const id = crypto.randomUUID();
	const passwordHash = await hashPassword(input.password);
	try {
		await db
			.prepare(
				'INSERT INTO users (id, email, display_name, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
			)
			.bind(id, email, displayName, passwordHash, now, now)
			.run();
	} catch (error) {
		// Two sign-ups with the same email at the same moment: the UNIQUE rule stops the second.
		if (String(error).includes('UNIQUE')) {
			return { ok: false, field: 'email', message: 'There is already an account with this email. Log in instead.' };
		}
		throw error;
	}
	return { ok: true, userId: id };
}

// Used when nobody has the email, so a wrong email takes as long as a wrong
// password and the timing doesn't reveal which emails have accounts.
let dummyHash: Promise<string> | undefined;

const WRONG_LOGIN = 'Wrong email or password.';

/** Checks an email and password. The same message for both mistakes, so nobody can test which emails exist. */
export async function logIn(
	db: D1Database,
	input: { email: string; password: string },
	now = Date.now(),
): Promise<AuthResult> {
	const email = normalizeEmail(input.email);
	const row = await db
		.prepare('SELECT id, password_hash FROM users WHERE email = ?')
		.bind(email)
		.first<{ id: string; password_hash: string }>();

	if (!row) {
		dummyHash ??= hashPassword('not-a-real-password');
		await verifyPassword(input.password, await dummyHash);
		return { ok: false, message: WRONG_LOGIN };
	}

	if (!(await verifyPassword(input.password, row.password_hash))) {
		return { ok: false, message: WRONG_LOGIN };
	}

	// Right password, saved with older settings: save it again with today's.
	if (needsRehash(row.password_hash)) {
		try {
			await db
				.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
				.bind(await hashPassword(input.password), now, row.id)
				.run();
		} catch (error) {
			// Not fatal: the log-in still works, and we try again next time.
			console.error('Password re-hash failed', error);
		}
	}
	return { ok: true, userId: row.id };
}

/** Changes a user's display name. */
export async function changeDisplayName(
	db: D1Database,
	userId: string,
	input: string,
	now = Date.now(),
): Promise<AuthResult> {
	const displayName = normalizeDisplayName(input);
	const problem = displayNameProblem(displayName);
	if (problem) return { ok: false, field: 'displayName', message: problem };
	await db
		.prepare('UPDATE users SET display_name = ?, updated_at = ? WHERE id = ?')
		.bind(displayName, now, userId)
		.run();
	return { ok: true, userId };
}
