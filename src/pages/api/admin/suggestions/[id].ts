// POST /api/admin/suggestions/<id>  (form field "decision": approve | reject)
// The owner approves or rejects a suggested person, then goes back to the list.
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { isAdmin } from '../../../../lib/admin';
import { isSameSiteRequest } from '../../../../lib/request';
import { reviewSuggestion } from '../../../../lib/suggestions';

export const prerender = false;

export const POST: APIRoute = async ({ request, url, params, locals, redirect }) => {
	if (!isSameSiteRequest(request, url)) return new Response('Request from another site.', { status: 403 });
	if (!isAdmin(locals.user)) return new Response('Not found', { status: 404 });
	const form = await request.formData();
	const decision = form.get('decision');
	if (decision !== 'approve' && decision !== 'reject') return new Response('Invalid decision', { status: 400 });
	const { error } = await reviewSuggestion(env.DB, Number(params.id), decision === 'approve');
	return redirect(`/admin/suggestions?${error ? `error=${encodeURIComponent(error)}` : `done=${decision}`}`, 303);
};
