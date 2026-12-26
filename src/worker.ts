// The Worker's entry point (wrangler.jsonc "main").
// - /api/rooms/<CODE>/ws: a player's WebSocket for a room. Checked here (signed
//   in, from our own site), then handed to that room's Durable Object.
// - Everything else: the Astro site.
import { handle } from '@astrojs/cloudflare/handler';
import { SESSION_COOKIE, validateSession } from './lib/session';
import { parseRoomCode } from '../shared/room';

export { RoomDurableObject } from './server/room-object';

const ROOM_SOCKET = /^\/api\/rooms\/([A-Za-z0-9]+)\/ws$/;

function readCookie(request: Request, name: string): string | undefined {
	for (const part of request.headers.get('Cookie')?.split(';') ?? []) {
		const [key, ...value] = part.trim().split('=');
		if (key === name) return decodeURIComponent(value.join('='));
	}
	return undefined;
}

async function roomSocket(request: Request, env: Env, rawCode: string): Promise<Response> {
	const url = new URL(request.url);
	if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
		return new Response('Expected a WebSocket', { status: 426 });
	}
	// Browsers always send Origin with WebSockets. Only our own pages may connect,
	// so another site can't open a socket with a visitor's cookie.
	if (request.headers.get('Origin') !== url.origin) return new Response('Forbidden', { status: 403 });

	const code = parseRoomCode(rawCode);
	if (!code) return new Response('No such room', { status: 404 });

	const session = await validateSession(env.DB, readCookie(request, SESSION_COOKIE));
	if (!session) return new Response('Please log in', { status: 401 });

	// Pass the signed-in player to the room. Headers from the browser can't reach
	// these: we build a fresh request with only what the room needs.
	const headers = new Headers({
		Upgrade: 'websocket',
		'X-Fame-User-Id': session.user.id,
		'X-Fame-User-Name': encodeURIComponent(session.user.displayName),
	});
	const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
	return stub.fetch(new Request('https://room/ws', { headers }));
}

export default {
	async fetch(request, env, context) {
		const match = new URL(request.url).pathname.match(ROOM_SOCKET);
		if (match) return roomSocket(request, env, match[1]);
		return handle(request, env, context);
	},
} satisfies ExportedHandler<Env>;
