import { beforeEach, describe, expect, it } from 'vitest';
import { verifyPassword } from '../src/lib/password';
import {
	changeDisplayName,
	displayNameProblem,
	logIn,
	normalizeDisplayName,
	normalizeEmail,
	signUp,
} from '../src/lib/users';
import { createTestDb } from './helpers/d1';

let db: D1Database;
let sqlite: ReturnType<typeof createTestDb>['sqlite'];

beforeEach(() => {
	({ db, sqlite } = createTestDb());
});

const anna = { email: 'Anna@Example.com ', displayName: '  Anna   B ', password: 'correct horse' };

describe('signUp', () => {
	it('creates the account with a normalized email and name, and a hashed password', async () => {
		const result = await signUp(db, anna);
		expect(result.ok).toBe(true);
		const row = sqlite.prepare('SELECT * FROM users').get() as Record<string, string>;
		expect(row.email).toBe('anna@example.com');
		expect(row.display_name).toBe('Anna B');
		expect(row.password_hash).not.toContain('correct horse');
		expect(await verifyPassword('correct horse', row.password_hash)).toBe(true);
	});

	it('refuses an email that is already used, whatever the capitals', async () => {
		await signUp(db, anna);
		const again = await signUp(db, { ...anna, email: 'ANNA@example.com' });
		expect(again).toMatchObject({ ok: false, field: 'email' });
	});

	it('checks every field', async () => {
		expect(await signUp(db, { ...anna, email: 'not-an-email' })).toMatchObject({ ok: false, field: 'email' });
		expect(await signUp(db, { ...anna, displayName: '   ' })).toMatchObject({ ok: false, field: 'displayName' });
		expect(await signUp(db, { ...anna, password: 'short' })).toMatchObject({ ok: false, field: 'password' });
		expect(sqlite.prepare('SELECT COUNT(*) AS n FROM users').get()).toEqual({ n: 0 });
	});
});

describe('logIn', () => {
	beforeEach(async () => {
		await signUp(db, anna);
	});

	it('accepts the right email and password (any capitals in the email)', async () => {
		expect(await logIn(db, { email: 'ANNA@example.com', password: 'correct horse' })).toMatchObject({ ok: true });
	});

	it('gives the same answer for a wrong password and an unknown email', async () => {
		const wrongPassword = await logIn(db, { email: 'anna@example.com', password: 'wrong horse' });
		const unknownEmail = await logIn(db, { email: 'nobody@example.com', password: 'correct horse' });
		expect(wrongPassword).toEqual({ ok: false, message: 'Wrong email or password.' });
		expect(unknownEmail).toEqual(wrongPassword);
	});

	it('re-hashes a password saved with old settings', async () => {
		const { hashPassword } = await import('../src/lib/password');
		sqlite.prepare('UPDATE users SET password_hash = ?').run(await hashPassword('correct horse', 1_000));
		expect(await logIn(db, { email: 'anna@example.com', password: 'correct horse' })).toMatchObject({ ok: true });
		const { password_hash } = sqlite.prepare('SELECT password_hash FROM users').get() as { password_hash: string };
		expect(password_hash.startsWith('pbkdf2-sha256$100000$')).toBe(true);
	});
});

describe('display names', () => {
	it('are tidied and limited to 20 characters (an emoji counts as one)', () => {
		expect(normalizeDisplayName('  Zoë \t Q  ')).toBe('Zoë Q');
		expect(displayNameProblem('')).not.toBeNull();
		expect(displayNameProblem('x'.repeat(20))).toBeNull();
		expect(displayNameProblem('x'.repeat(21))).not.toBeNull();
		expect(displayNameProblem('🦁'.repeat(20))).toBeNull();
		expect(displayNameProblem('bad\u0000name')).not.toBeNull();
	});

	it('can be changed', async () => {
		const result = await signUp(db, anna);
		if (!result.ok) throw new Error('sign-up failed');
		expect(await changeDisplayName(db, result.userId, ' Queen Anna ')).toMatchObject({ ok: true });
		expect(sqlite.prepare('SELECT display_name FROM users').get()).toEqual({ display_name: 'Queen Anna' });
		expect(await changeDisplayName(db, result.userId, '')).toMatchObject({ ok: false, field: 'displayName' });
	});

	it('emails are matched without spaces or capitals', () => {
		expect(normalizeEmail('  Anna@Example.COM ')).toBe('anna@example.com');
	});
});
