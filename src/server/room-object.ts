// One Durable Object per room code (e.g. "KQ7XM"). It holds the room and the
// game, runs the rules (shared/room.ts and shared/engine.ts), and talks to the
// players over WebSockets. It is the boss: players only send intents; it checks
// them and sends everyone the new state. The deck (randomness) and the timers
// (alarms) live only here.
//
// WebSocket hibernation: the object can sleep while everyone is just looking at
// the board. Each socket carries who it belongs to (serializeAttachment), and
// the room is kept in storage, so nothing is lost when it wakes up again.
//
// Name checks (Phase 5): the player searches (the results go only to them),
// picks a person, and the check runs here against Wikidata (src/server/wikimedia.ts,
// cached in D1) and the owner's approved extra people. If it can't decide, the
// table votes. Each player is sent only their own wildcard hand (2.6).
import { DurableObject } from 'cloudflare:workers';
import map from '../../public/assets/map/countries.json';
import { CATEGORIES } from '../../shared/config';
import type { AnswerCategory, Ctx, MapData } from '../../shared/engine';
import { judge, judgeAny, personFacts, type Candidate } from '../../shared/wikidata';
import { getExtraPerson, judgeExtraPerson, searchExtraPeople } from '../lib/suggestions';
import { d1Cache, searchPeople, wikidataSource } from './wikimedia';
import {
	act,
	advance,
	connect,
	createRoom,
	disconnect,
	finishCheck,
	nameWithVote,
	pauseForSearch,
	resumeAfterSearch,
	nextAlarm,
	searchProblem,
	startCheck,
	syncOnline,
	viewFor,
	type CheckVerdict,
	type Intent,
	type RoomState,
	type RoomUser,
	type RoomView,
} from '../../shared/room';

const MAP: MapData = { codes: map.countries.map((c) => c.code), neighbours: map.neighbours };
const CODES = new Set(MAP.codes);
const COUNTRY_NAMES: Record<string, string> = Object.fromEntries(map.countries.map((c) => [c.code, c.name]));

/** What a player can send on top of the room intents: searching for a name and picking a result. */
type NameIntent = { t: 'search'; query: string } | { t: 'choose'; id: string };

/** Who a socket belongs to (kept with the socket while the object sleeps). */
interface Attachment {
	userId: string;
	name: string;
}

/** What the server sends. */
export type ServerMessage =
	| { t: 'state'; room: RoomView; you: string; now: number }
	| { t: 'candidates'; query: string; people: Candidate[] }
	| { t: 'error'; message: string };

/** Randomness from the Workers crypto API: 0 ≤ x < 1. */
function secureRandom(): number {
	return crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
}

export class RoomDurableObject extends DurableObject<Env> {
	private room: RoomState | null = null;

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		// Load the room before handling anything (also after waking from hibernation).
		ctx.blockConcurrencyWhile(async () => {
			const stored = (await ctx.storage.get<RoomState>('room')) ?? null;
			this.room = stored ? syncOnline(stored, this.connectedUsers(), Date.now()) : null;
		});
	}

	private gameCtx(): Ctx {
		return { map: MAP, rng: secureRandom, now: Date.now() };
	}

	private connectedUsers(except?: WebSocket): string[] {
		return this.ctx
			.getWebSockets()
			.filter((ws) => ws !== except)
			.map((ws) => (ws.deserializeAttachment() as Attachment | null)?.userId)
			.filter((id): id is string => typeof id === 'string');
	}

	/** Saves the room and sets the alarm for the next timer (answer, vote, away turn, game clock). */
	private async save(): Promise<void> {
		if (!this.room) return;
		await this.ctx.storage.put('room', this.room);
		const at = nextAlarm(this.room);
		if (at === null) await this.ctx.storage.deleteAlarm();
		else await this.ctx.storage.setAlarm(Math.max(at, Date.now() + 10));
	}

	/** Sends every connected player the current state. */
	private broadcast(): void {
		if (!this.room) return;
		const now = Date.now();
		for (const ws of this.ctx.getWebSockets()) {
			const who = ws.deserializeAttachment() as Attachment | null;
			if (!who) continue;
			// Each player gets their own view: other players' wildcards are hidden (2.6).
			this.sendTo(ws, { t: 'state', room: viewFor(this.room, who.userId), you: who.userId, now });
		}
	}

	private sendTo(ws: WebSocket, message: ServerMessage): void {
		try {
			ws.send(JSON.stringify(message));
		} catch {
			// The socket is closing; its close handler cleans up.
		}
	}

	// ---------- Requests from the Worker (src/worker.ts and the /api/rooms route) ----------

	async fetch(request: Request): Promise<Response> {
		const url = new URL(request.url);

		// POST /create {code, host}: a new room. 409 if the code is taken.
		if (url.pathname === '/create' && request.method === 'POST') {
			if (this.room) return new Response('taken', { status: 409 });
			const { code, host } = (await request.json()) as { code: string; host: RoomUser };
			this.room = createRoom(code, host, Date.now());
			await this.save();
			return Response.json({ code });
		}

		// GET /info: does the room exist, and what's going on?
		if (url.pathname === '/info') {
			if (!this.room) return Response.json({ exists: false });
			return Response.json({ exists: true, phase: this.room.phase, seats: this.room.seats.length });
		}

		// GET /ws: a player connects. The Worker has already checked the session and passes the user.
		if (url.pathname === '/ws') {
			if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
				return new Response('Expected a WebSocket', { status: 426 });
			}
			if (!this.room) return new Response('No such room', { status: 404 });
			const userId = request.headers.get('X-Fame-User-Id');
			const name = request.headers.get('X-Fame-User-Name');
			if (!userId || !name) return new Response('Not signed in', { status: 401 });

			const pair = new WebSocketPair();
			const [client, server] = Object.values(pair);
			this.ctx.acceptWebSocket(server);
			server.serializeAttachment({ userId, name } satisfies Attachment);

			const joined = connect(this.room, { id: userId, name: decodeURIComponent(name) });
			this.room = advance(joined.room, this.gameCtx());
			await this.save();
			if (joined.error) this.sendTo(server, { t: 'error', message: joined.error });
			this.broadcast();
			return new Response(null, { status: 101, webSocket: client });
		}

		return new Response('Not found', { status: 404 });
	}

	// ---------- WebSocket events (hibernation API) ----------

	async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
		const who = ws.deserializeAttachment() as Attachment | null;
		if (!who || !this.room) return;
		if (typeof message === 'string' && message.length > 4000) return;
		let intent: Intent | NameIntent;
		try {
			intent = JSON.parse(typeof message === 'string' ? message : new TextDecoder().decode(message));
		} catch {
			this.sendTo(ws, { t: 'error', message: 'Invalid message.' });
			return;
		}
		if (intent?.t === 'search') return this.search(ws, who, String(intent.query ?? '').slice(0, 100));
		if (intent?.t === 'choose') return this.choose(ws, who, String(intent.id ?? ''));
		const outcome = act(this.room, who.userId, intent as Intent, this.gameCtx());
		this.room = outcome.room;
		await this.save();
		if (outcome.error) this.sendTo(ws, { t: 'error', message: outcome.error });
		this.broadcast();
	}

	// ---------- Name checks (Phase 5) ----------

	/**
	 * The player typed a name: search the owner's extra people and Wikipedia, and
	 * send the matches to that player only. If Wikipedia can't be searched, the
	 * typed name goes to a vote so the game never gets stuck.
	 */
	private async search(ws: WebSocket, who: Attachment, query: string): Promise<void> {
		if (!this.room) return;
		const problem = searchProblem(this.room, who.userId);
		if (problem) return this.sendTo(ws, { t: 'error', message: problem });
		if (query.trim().length < 2) return this.sendTo(ws, { t: 'error', message: 'Type at least 2 letters.' });

		// Stop the answer timer while searching: slow Wikipedia must never eat the player's time.
		const paused = pauseForSearch(this.room, who.userId, this.gameCtx());
		if (paused.error) return this.sendTo(ws, { t: 'error', message: paused.error });
		this.room = paused.room;
		await this.save();
		this.broadcast(); // everyone sees "Searching…"

		const cache = d1Cache(this.env.DB);
		let people: Candidate[];
		try {
			const [extra, wiki] = await Promise.all([
				searchExtraPeople(this.env.DB, query),
				searchPeople(query, cache, wikidataSource(cache, { maxRequests: 12 }), { timeoutMs: 6000 }),
			]);
			people = [...extra, ...wiki].slice(0, 5);
		} catch (error) {
			console.error('Search failed', error);
			this.room = resumeAfterSearch(this.room, this.gameCtx());
			const outcome = nameWithVote(this.room, who.userId, query, 'Couldn’t search Wikipedia right now, so the table votes.', this.gameCtx());
			this.room = outcome.room;
			await this.save();
			if (outcome.error) this.sendTo(ws, { t: 'error', message: outcome.error });
			this.broadcast();
			return;
		}
		// Remember what was offered, so a pick can only be one of these (and survives hibernation).
		await this.ctx.storage.put(`offered:${who.userId}`, people);
		// The list is ready: the answer timer runs again from where it stopped.
		this.room = resumeAfterSearch(this.room, this.gameCtx());
		await this.save();
		this.sendTo(ws, { t: 'candidates', query, people });
		this.broadcast();
	}

	/** The player picked one of the offered people: the answer goes in and the check runs. */
	private async choose(ws: WebSocket, who: Attachment, id: string): Promise<void> {
		if (!this.room) return;
		const offered = (await this.ctx.storage.get<Candidate[]>(`offered:${who.userId}`)) ?? [];
		const person = offered.find((p) => p.id === id);
		if (!person) return this.sendTo(ws, { t: 'error', message: 'Search again and pick someone from the list.' });

		const token = crypto.randomUUID();
		const started = startCheck(this.room, who.userId, person, token, this.gameCtx());
		this.room = started.room;
		await this.save();
		if (started.error) {
			this.sendTo(ws, { t: 'error', message: started.error });
			this.broadcast();
			return;
		}
		await this.ctx.storage.delete(`offered:${who.userId}`);
		this.broadcast(); // everyone sees "Checking Lionel Messi…"

		const step = this.room.game?.step;
		const verdict =
			step?.name === 'check'
				? await this.runCheck(person, step.country, step.category)
				: step?.name === 'race'
					? await this.runCheck(person, step.country, 'any')
					: ({ decided: false, reason: 'the turn changed' } as const);
		// The room may have moved on while Wikidata answered: finishCheck ignores an old check.
		this.room = finishCheck(this.room, token, verdict, this.gameCtx());
		await this.save();
		this.broadcast();
	}

	/** Checks a picked person (rulebook 3.1): an approved extra person, or Wikidata. Never throws. */
	private async runCheck(person: Candidate, country: string, category: AnswerCategory): Promise<CheckVerdict> {
		try {
			if (category === 'any') {
				// Revolution, Open Season: any category that can be checked (6.4).
				if (person.id.startsWith('extra:')) {
					const extra = await getExtraPerson(this.env.DB, Number(person.id.slice(6)));
					if (!extra) return { decided: false, reason: 'that person was removed' };
					return judgeExtraPerson(extra, country, extra.category === 'friends-family' ? 'athletes' : extra.category);
				}
				const cache = d1Cache(this.env.DB);
				const facts = await personFacts(person.id, wikidataSource(cache, { maxRequests: 12 }), CODES, {
					label: person.label,
					description: person.description,
				});
				return judgeAny(facts, country, COUNTRY_NAMES);
			}
			if (!(CATEGORIES as readonly string[]).includes(category) || category === 'friends-family') {
				return { decided: false, reason: 'this category is voted on' };
			}
			if (person.id.startsWith('extra:')) {
				const extra = await getExtraPerson(this.env.DB, Number(person.id.slice(6)));
				return extra ? judgeExtraPerson(extra, country, category) : { decided: false, reason: 'that person was removed' };
			}
			const cache = d1Cache(this.env.DB);
			const facts = await personFacts(person.id, wikidataSource(cache, { maxRequests: 12 }), CODES, {
				label: person.label,
				description: person.description,
			});
			return judge(facts, country, category, COUNTRY_NAMES);
		} catch (error) {
			console.error('Check failed', error);
			return { decided: false, reason: 'Wikidata didn’t answer' };
		}
	}

	async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
		await this.closed(ws);
		try {
			ws.close(code === 1005 ? 1000 : code, reason);
		} catch {
			// Already closed.
		}
	}

	async webSocketError(ws: WebSocket): Promise<void> {
		await this.closed(ws);
	}

	private async closed(ws: WebSocket): Promise<void> {
		const who = ws.deserializeAttachment() as Attachment | null;
		if (!who || !this.room) return;
		const stillConnected = this.connectedUsers(ws).includes(who.userId);
		this.room = advance(disconnect(this.room, who.userId, Date.now(), stillConnected), this.gameCtx());
		await this.save();
		this.broadcast();
	}

	// ---------- Timers ----------

	async alarm(): Promise<void> {
		if (!this.room) return;
		this.room = advance(this.room, this.gameCtx());
		await this.save();
		this.broadcast();
	}
}
