// POST /api/auth/logout
// Deletes this session in D1 and removes the cookie.
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { clearSessionCookie, isSameSiteRequest, json } from '../../../lib/request';
import { deleteSession } from '../../../lib/session';

export const prerender = false;

export const POST: APIRoute = async ({ request, url, cookies, locals }) => {
	if (!isSameSiteRequest(request, url)) return json({ error: 'Request from another site.' }, 403);

	if (locals.session) await deleteSession(env.DB, locals.session.id);
	clearSessionCookie(cookies);
	return json({ ok: true });
};
