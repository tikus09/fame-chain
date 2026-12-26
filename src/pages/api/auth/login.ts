// POST /api/auth/login  { email, password }
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { isSameSiteRequest, json, readFields, setSessionCookie } from '../../../lib/request';
import { createSession } from '../../../lib/session';
import { logIn } from '../../../lib/users';

export const prerender = false;

export const POST: APIRoute = async ({ request, url, cookies }) => {
	if (!isSameSiteRequest(request, url)) return json({ error: 'Request from another site.' }, 403);

	const fields = await readFields(request, ['email', 'password'] as const);
	if (!fields) return json({ error: 'Invalid request.' }, 400);

	const result = await logIn(env.DB, fields);
	if (!result.ok) return json({ error: result.message }, 401);

	const { token, session } = await createSession(env.DB, result.userId);
	setSessionCookie(cookies, url, token, session.expiresAt);
	return json({ ok: true });
};
