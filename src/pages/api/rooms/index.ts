// POST /api/rooms: a signed-in player creates a room and becomes its host.
// Answers { code }, e.g. { code: "KQ7XM" }; the page then opens /room/KQ7XM.
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { isSameSiteRequest, json } from '../../../lib/request';
import { makeRoomCode } from '../../../../shared/room';

export const prerender = false;

const random = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;

export const POST: APIRoute = async ({ request, url, locals }) => {
	if (!isSameSiteRequest(request, url)) return json({ error: 'Request from another site.' }, 403);
	if (!locals.user) return json({ error: 'Please log in to create a room.' }, 401);

	// A code could already be in use (very unlikely): try a few.
	for (let attempt = 0; attempt < 5; attempt++) {
		const code = makeRoomCode(random);
		const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
		const response = await stub.fetch('https://room/create', {
			method: 'POST',
			body: JSON.stringify({ code, host: { id: locals.user.id, name: locals.user.displayName } }),
		});
		if (response.ok) return json({ code });
		if (response.status !== 409) break;
	}
	return json({ error: 'Could not create a room. Please try again.' }, 500);
};
