// POST /api/suggestions  { name, country, category, note? }
// "Suggest a person" (rulebook 3.6): saved for the owner to review at /admin/suggestions.
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { isSameSiteRequest, json, readFields } from '../../lib/request';
import { createSuggestion } from '../../lib/suggestions';

export const prerender = false;

export const POST: APIRoute = async ({ request, url, locals }) => {
	if (!isSameSiteRequest(request, url)) return json({ error: 'Request from another site.' }, 403);
	if (!locals.user) return json({ error: 'Please log in to suggest a person.' }, 401);
	const fields = await readFields(request, ['name', 'country', 'category', 'note'] as const);
	if (!fields) return json({ error: 'Invalid request.' }, 400);
	const result = await createSuggestion(env.DB, locals.user.id, fields);
	if (result.error) return json({ error: result.error }, 400);
	return json({ ok: true, id: result.id });
};
