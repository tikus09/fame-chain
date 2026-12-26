// Password hashing with PBKDF2-SHA256 from the Web Crypto API, built into
// Cloudflare Workers (and Node.js, so the tests run the same code).
//
// Hashes look like:  pbkdf2-sha256$<iterations>$<salt base64>$<key base64>
// The settings are saved inside each hash, so ITERATIONS can change later and
// old hashes still verify (needsRehash tells the log-in code to upgrade them).

/**
 * 100,000 is the most the Workers runtime allows for PBKDF2. OWASP recommends
 * more (600,000 for SHA-256), so raise it if Cloudflare ever lifts the cap.
 */
export const ITERATIONS = 100_000;
const SALT_BYTES = 16;
const KEY_BITS = 256;
const PREFIX = 'pbkdf2-sha256';

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

/** What's wrong with a new password, or null if it's fine. */
export function passwordProblem(password: string): string | null {
	if (password.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
	if (password.length > PASSWORD_MAX) return `Use at most ${PASSWORD_MAX} characters.`;
	return null;
}

async function deriveKey(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<Uint8Array> {
	// NFKC: visually identical Unicode characters count as the same password.
	const material = await crypto.subtle.importKey(
		'raw',
		new TextEncoder().encode(password.normalize('NFKC')),
		'PBKDF2',
		false,
		['deriveBits'],
	);
	const bits = await crypto.subtle.deriveBits(
		{ name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
		material,
		KEY_BITS,
	);
	return new Uint8Array(bits);
}

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** Compares in the same time whatever the bytes, so timing reveals nothing. */
export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
	return diff === 0;
}

interface ParsedHash {
	iterations: number;
	salt: Uint8Array<ArrayBuffer>;
	key: Uint8Array;
}

function parseHash(hash: string): ParsedHash | null {
	const parts = hash.split('$');
	if (parts.length !== 4 || parts[0] !== PREFIX) return null;
	const iterations = Number(parts[1]);
	if (!Number.isInteger(iterations) || iterations < 1) return null;
	try {
		const salt = fromBase64(parts[2]);
		const key = fromBase64(parts[3]);
		if (salt.length === 0 || key.length === 0) return null;
		return { iterations, salt, key };
	} catch {
		return null; // not valid base64
	}
}

export async function hashPassword(password: string, iterations = ITERATIONS): Promise<string> {
	const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
	const key = await deriveKey(password, salt, iterations);
	return `${PREFIX}$${iterations}$${toBase64(salt)}$${toBase64(key)}`;
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
	const parsed = parseHash(hash);
	if (!parsed) return false;
	const key = await deriveKey(password, parsed.salt, parsed.iterations);
	return constantTimeEqual(key, parsed.key);
}

/** True if a hash was made with other settings than today's, so it should be saved again. */
export function needsRehash(hash: string): boolean {
	const parsed = parseHash(hash);
	return parsed !== null && parsed.iterations !== ITERATIONS;
}
