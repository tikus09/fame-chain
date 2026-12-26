// POST /api/me/display-name  { displayName }
// Changes the logged-in player's display name (the name shown at the table).
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { isSameSiteRequest, json, readFields } from '../../../lib/request';
import { changeDisplayName } from '../../../lib/users';

export const prerender = false;

export const POST: APIRoute = async ({ request, url, locals }) => {
	if (!isSameSiteRequest(request, url)) return json({ error: 'Request from another site.' }, 403);
	if (!locals.user) return json({ error: 'Please log in again.' }, 401);

	const fields = await readFields(request, ['displayName'] as const);
	if (!fields) return json({ error: 'Invalid request.' }, 400);

	const result = await changeDisplayName(env.DB, locals.user.id, fields.displayName);
	if (!result.ok) return json({ error: result.message, field: result.field }, 400);
	return json({ ok: true });
};
