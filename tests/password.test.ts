import { describe, expect, it } from 'vitest';
import {
	constantTimeEqual,
	hashPassword,
	ITERATIONS,
	needsRehash,
	passwordProblem,
	verifyPassword,
} from '../src/lib/password';

describe('hashPassword / verifyPassword', () => {
	it('accepts the right password and rejects a wrong one', async () => {
		const hash = await hashPassword('correct horse battery');
		expect(await verifyPassword('correct horse battery', hash)).toBe(true);
		expect(await verifyPassword('correct horse batterY', hash)).toBe(false);
		expect(await verifyPassword('', hash)).toBe(false);
	});

	it('saves the algorithm and settings in the hash, never the password', async () => {
		const hash = await hashPassword('hunter2hunter2');
		const [algorithm, iterations, salt, key] = hash.split('$');
		expect(algorithm).toBe('pbkdf2-sha256');
		expect(Number(iterations)).toBe(ITERATIONS);
		expect(atob(salt)).toHaveLength(16); // 16-byte salt
		expect(atob(key)).toHaveLength(32); // 256-bit key
		expect(hash).not.toContain('hunter2');
	});

	it('uses a new random salt each time, so the same password gives different hashes', async () => {
		const a = await hashPassword('same password');
		const b = await hashPassword('same password');
		expect(a).not.toBe(b);
		expect(await verifyPassword('same password', a)).toBe(true);
		expect(await verifyPassword('same password', b)).toBe(true);
	});

	it('treats look-alike Unicode as the same password (NFKC)', async () => {
		// "ﬁ" (one ligature character) and "fi" (two letters)
		const hash = await hashPassword('ﬁrefly-ﬁrefly');
		expect(await verifyPassword('firefly-firefly', hash)).toBe(true);
	});

	it('still verifies hashes made with other settings, and flags them for re-hashing', async () => {
		const old = await hashPassword('upgrade me please', 1_000);
		expect(old.startsWith('pbkdf2-sha256$1000$')).toBe(true);
		expect(await verifyPassword('upgrade me please', old)).toBe(true);
		expect(needsRehash(old)).toBe(true);
		expect(needsRehash(await hashPassword('upgrade me please'))).toBe(false);
	});

	it('rejects broken or foreign hashes instead of crashing', async () => {
		for (const bad of [
			'',
			'nonsense',
			'scrypt$16384$8$1$abc$def',
			'pbkdf2-sha256$abc$AAAA$AAAA',
			'pbkdf2-sha256$0$AAAA$AAAA',
			'pbkdf2-sha256$1000$!!!$AAAA',
			'pbkdf2-sha256$1000$$',
		]) {
			expect(await verifyPassword('anything at all', bad)).toBe(false);
			expect(needsRehash(bad)).toBe(false);
		}
	});
});

describe('passwordProblem', () => {
	it('needs 8 to 128 characters', () => {
		expect(passwordProblem('1234567')).toMatch(/at least 8/);
		expect(passwordProblem('12345678')).toBeNull();
		expect(passwordProblem('x'.repeat(128))).toBeNull();
		expect(passwordProblem('x'.repeat(129))).toMatch(/at most 128/);
	});
});

describe('constantTimeEqual', () => {
	it('compares bytes', () => {
		expect(constantTimeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(true);
		expect(constantTimeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4]))).toBe(false);
		expect(constantTimeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2, 3]))).toBe(false);
	});
});
