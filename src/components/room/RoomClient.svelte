<script lang="ts">
	// A room's live connection. Opens a WebSocket to the room's Durable Object,
	// shows whatever state the server sends (lobby or game), and sends the
	// player's intents. If the connection drops it reconnects by itself; the
	// server puts you back in your seat.
	import { onMount } from 'svelte';
	import Lobby from './Lobby.svelte';
	import RoomGame from './RoomGame.svelte';
	import type { MapData } from '../../../shared/engine';
	import type { RoomView } from '../../../shared/room';
	import type { Candidate } from '../../../shared/wikidata';
	import type { ClientIntent } from './RoomGame.svelte';

	interface Props {
		code: string;
		map: MapData;
		countryNames: Record<string, string>;
	}
	let { code, map, countryNames }: Props = $props();

	let room = $state<RoomView | null>(null);
	/** This player's latest search results (only they get them). */
	let candidates = $state<{ query: string; people: Candidate[] } | null>(null);
	let you = $state('');
	let status = $state<'connecting' | 'open' | 'reconnecting'>('connecting');
	let message = $state<string | null>(null);
	/** Server clock minus this browser's clock, so timers show the server's time. */
	let offset = 0;
	let now = $state(Date.now());

	let socket: WebSocket | null = null;
	let retries = 0;
	let closedByUs = false;
	let messageTimer: ReturnType<typeof setTimeout> | undefined;

	function showMessage(text: string) {
		message = text;
		clearTimeout(messageTimer);
		messageTimer = setTimeout(() => (message = null), 6000);
	}

	function open() {
		const protocol = location.protocol === 'https:' ? 'wss' : 'ws';
		const ws = new WebSocket(`${protocol}://${location.host}/api/rooms/${code}/ws`);
		socket = ws;
		ws.onopen = () => {
			status = 'open';
			retries = 0;
		};
		ws.onmessage = (event) => {
			const data = JSON.parse(event.data);
			if (data.t === 'state') {
				room = data.room;
				you = data.you;
				offset = data.now - Date.now();
				now = data.now;
			} else if (data.t === 'candidates') {
				candidates = { query: data.query, people: data.people };
			} else if (data.t === 'error') {
				showMessage(data.message);
			}
		};
		ws.onclose = () => {
			if (closedByUs) return;
			status = 'reconnecting';
			// Try again: quickly at first, then every 10 seconds at most.
			const delay = Math.min(10_000, 500 * 2 ** retries++);
			setTimeout(open, delay);
		};
	}

	function send(intent: ClientIntent) {
		if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(intent));
		else showMessage('Not connected right now. Trying to reconnect…');
	}

	onMount(() => {
		open();
		const tick = setInterval(() => (now = Date.now() + offset), 250);

		// Leaving the page: close the connection so the others see you go offline
		// straight away. (Browsers can keep a left page alive in their back/forward
		// cache, with the connection still open.) Coming back to it: reconnect.
		const onHide = () => {
			closedByUs = true;
			socket?.close(1000, 'left the page');
		};
		const onShow = (event: PageTransitionEvent) => {
			if (event.persisted) {
				closedByUs = false;
				status = 'reconnecting';
				open();
			}
		};
		window.addEventListener('pagehide', onHide);
		window.addEventListener('pageshow', onShow);

		return () => {
			closedByUs = true;
			clearInterval(tick);
			window.removeEventListener('pagehide', onHide);
			window.removeEventListener('pageshow', onShow);
			socket?.close();
		};
	});

	function leave() {
		send({ t: 'leave' });
		closedByUs = true;
		setTimeout(() => (location.href = '/'), 150);
	}
</script>

{#if status === 'reconnecting'}
	<p class="connection" role="status">Connection lost. Reconnecting…</p>
{/if}

{#if !room}
	<p class="waiting" role="status">Joining room {code}…</p>
{:else if room.phase === 'lobby'}
	<Lobby {room} {you} {message} {send} onleave={leave} />
{:else}
	<RoomGame {room} {you} {map} {countryNames} {now} {message} {candidates} {send} />
{/if}

<style>
	.connection {
		position: sticky;
		top: 0;
		z-index: 30;
		margin: 0 auto 8px;
		max-width: 30rem;
		background: #fff3a3;
		color: #1a1a1a;
		text-align: center;
		font-weight: var(--weight-semibold);
		padding: 6px 12px;
		border-radius: 0 0 12px 12px;
	}
	.waiting {
		text-align: center;
		font-size: var(--text-xl);
		margin-top: var(--space-12);
	}
</style>
