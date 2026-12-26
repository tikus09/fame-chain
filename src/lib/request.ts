// Small helpers for incoming requests, shared by pages and API routes.
import type { AstroCookies } from 'astro';
import { SESSION_COOKIE } from './session';

/**
 * True if a POST came from a page on our own site. Browsers say where a
 * request comes from (Sec-Fetch-Site, or the Origin header), so another
 * website can't make a visitor's browser act for them while they're logged
 * in ("cross-site request forgery").
 */
export function isSameSiteRequest(request: Request, url: URL): boolean {
	const site = request.headers.get('sec-fetch-site');
	if (site) return site === 'same-origin';
	return request.headers.get('origin') === url.origin;
}

/**
 * Where to go next (?next=/lobby), but only addresses on our own site, so a
 * link can't send people to another website ("//evil.example").
 */
export function safeLocalPath(value: string | null | undefined, fallback = '/'): string {
	if (!value || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return fallback;
	return value;
}

/** A JSON answer for the API routes. */
export function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
	});
}

/** Reads a JSON body with string fields. Missing or non-string fields become "". */
export async function readFields<K extends string>(request: Request, keys: readonly K[]): Promise<Record<K, string> | null> {
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return null;
	}
	if (typeof body !== 'object' || body === null) return null;
	const record = body as Record<string, unknown>;
	const out = {} as Record<K, string>;
	for (const key of keys) {
		const value = record[key];
		out[key] = typeof value === 'string' ? value : '';
	}
	return out;
}

/**
 * Puts the session token in a cookie the page's JavaScript can't read
 * (httpOnly), that's only sent over HTTPS (secure; plain http on localhost
 * is allowed for development) and not sent along when another site links
 * or posts here (sameSite lax).
 */
export function setSessionCookie(cookies: AstroCookies, url: URL, token: string, expiresAt: Date): void {
	cookies.set(SESSION_COOKIE, token, {
		httpOnly: true,
		secure: url.protocol === 'https:',
		sameSite: 'lax',
		path: '/',
		expires: expiresAt,
	});
}

export function clearSessionCookie(cookies: AstroCookies): void {
	cookies.delete(SESSION_COOKIE, { path: '/' });
}
