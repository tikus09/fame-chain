<script lang="ts">
	// The lobby (BUILD_PLAN screen 2): the share link, up to 5 seats in player
	// colours, each player's colour choice, the host's room settings
	// (rulebook section 10) and the host's Start button.
	import { CONFIG } from '../../../shared/config';
	import type { Settings } from '../../../shared/engine';
	import type { Intent, RoomView } from '../../../shared/room';

	interface Props {
		room: RoomView;
		you: string;
		message: string | null;
		send: (intent: Intent) => void;
		onleave: () => void;
	}
	let { room, you, message, send, onleave }: Props = $props();

	const COLOUR_NAMES = ['Mint', 'Orange', 'Pink', 'Red', 'Teal'];
	const isHost = $derived(room.hostId === you);
	const mySeat = $derived(room.seats.find((s) => s.userId === you));
	const shareUrl = $derived(`${location.origin}/room/${room.code}`);
	const canStart = $derived(isHost && room.seats.length >= CONFIG.minPlayers);

	let copied = $state(false);
	async function copyLink() {
		try {
			await navigator.clipboard.writeText(shareUrl);
			copied = true;
			setTimeout(() => (copied = false), 2000);
		} catch {
			// Clipboard blocked: the link is selectable in the box.
		}
	}

	// The host's latest settings. Each change builds on the previous one, even
	// before the server has answered (two quick changes mustn't undo each other).
	// svelte-ignore state_referenced_locally
	let latest = $state<Settings>({ ...room.settings });
	$effect(() => {
		latest = { ...room.settings };
	});
	function setting<K extends keyof Settings>(key: K, value: Settings[K]) {
		latest = { ...latest, [key]: value };
		send({ t: 'settings', settings: latest });
	}
</script>

<div class="lobby">
	<header class="head">
		<div>
			<p class="label">Room</p>
			<h1 class="code">{room.code}</h1>
			{#if room.settings.testMode}<p class="test-badge" title="Everyone starts with one of each wildcard and some Fame; no peace period">TEST MODE</p>{/if}
		</div>
		<div class="share">
			<label class="field-label" for="share-link">Invite friends with this link</label>
			<div class="share-row">
				<input id="share-link" class="input" readonly value={shareUrl} onfocus={(e) => e.currentTarget.select()} />
				<button type="button" class="btn btn-light" onclick={copyLink}>{copied ? 'Copied!' : 'Copy link'}</button>
			</div>
		</div>
	</header>

	{#if message}
		<p class="alert alert-error" role="alert">{message}</p>
	{/if}

	<div class="columns">
		<section class="panel seats" aria-labelledby="seats-heading">
			<h2 id="seats-heading">Players ({room.seats.length}/{CONFIG.maxPlayers})</h2>
			<ol>
				{#each Array.from({ length: CONFIG.maxPlayers }, (_, i) => room.seats[i]) as seat, i (seat?.userId ?? `empty-${i}`)}
					<li class="seat" class:empty={!seat} style:--colour={seat?.colour ?? '#ddd'}>
						{#if seat}
							<span class="dot" aria-hidden="true"></span>
							<span class="name">
								{seat.name}
								{#if seat.userId === you}<span class="muted">(you)</span>{/if}
								{#if seat.userId === room.hostId}<span class="host" title="Host">★ host</span>{/if}
							</span>
							<span class="status" class:on={room.online.includes(seat.userId)}>
								{room.online.includes(seat.userId) ? 'online' : 'offline'}
							</span>
						{:else}
							<span class="dot" aria-hidden="true"></span>
							<span class="name muted">Waiting for a player…</span>
						{/if}
					</li>
				{/each}
			</ol>

			{#if mySeat}
				<div class="my-colour">
					<span class="field-label" id="colour-label">Your colour</span>
					<div class="colours" role="radiogroup" aria-labelledby="colour-label">
						{#each CONFIG.playerColours as colour, c (colour)}
							{@const taken = room.seats.some((s) => s.userId !== you && s.colour === colour)}
							<button
								type="button"
								class="swatch"
								role="radio"
								aria-checked={mySeat.colour === colour}
								aria-label={COLOUR_NAMES[c]}
								title={taken ? `${COLOUR_NAMES[c]} (taken)` : COLOUR_NAMES[c]}
								disabled={taken}
								style:background={colour}
								onclick={() => send({ t: 'colour', colour })}
							></button>
						{/each}
					</div>
				</div>
			{:else}
				<p class="muted">You’re watching: the room is full.</p>
			{/if}
		</section>

		<section class="panel settings" aria-labelledby="settings-heading">
			<h2 id="settings-heading">Room settings</h2>
			{#if !isHost}<p class="muted">Only the host can change these.</p>{/if}
			<fieldset disabled={!isHost}>
				<label class="field">
					<span class="field-label">Mode</span>
					<select class="input" disabled>
						<option>Slow-paced</option>
					</select>
				</label>
				<label class="field">
					<span class="field-label">Time limit (minutes)</span>
					<input
						class="input"
						type="number"
						min={CONFIG.timeLimitMinutesMin}
						max={CONFIG.timeLimitMinutesMax}
						value={room.settings.timeLimitMinutes}
						onchange={(e) => setting('timeLimitMinutes', Number(e.currentTarget.value))}
					/>
				</label>
				<label class="field">
					<span class="field-label">Answer timer</span>
					<select
						class="input"
						value={room.settings.answerSeconds}
						onchange={(e) => setting('answerSeconds', Number(e.currentTarget.value))}
					>
						{#each CONFIG.answerSecondsOptions as seconds (seconds)}
							<option value={seconds}>{seconds} seconds</option>
						{/each}
					</select>
				</label>
				<label class="field">
					<span class="field-label">Attack style</span>
					<select
						class="input"
						value={room.settings.attackStyle ?? 'duel'}
						onchange={(e) => setting('attackStyle', e.currentTarget.value as 'duel' | 'blitz')}
					>
						<option value="duel">Duel: take turns naming people (7.4)</option>
						<option value="blitz">Blitz: the attacker names {CONFIG.blitzCategories.length} people in {CONFIG.blitzSeconds} s (7.6)</option>
					</select>
				</label>
				<label class="check">
					<input
						type="checkbox"
						checked={room.settings.friendsFamily}
						onchange={(e) => setting('friendsFamily', e.currentTarget.checked)}
					/>
					<span>Friends &amp; Family cards <small class="muted">(off: drawn again, handy with strangers)</small></span>
				</label>
				<label class="check">
					<input
						type="checkbox"
						checked={room.settings.freePlacement}
						onchange={(e) => setting('freePlacement', e.currentTarget.checked)}
					/>
					<span>Free placement <small class="muted">(claim any free country)</small></span>
				</label>
				{#if CONFIG.testModeAvailable}
					<label class="check">
						<input
							type="checkbox"
							checked={room.settings.testMode === true}
							onchange={(e) => setting('testMode', e.currentTarget.checked)}
						/>
						<span>Test mode <small class="muted">(everyone starts with one of each wildcard and {CONFIG.testModeFame} Fame, no peace period; not a real game)</small></span>
					</label>
				{/if}
			</fieldset>
			<p class="muted small">
				Answers are checked on Wikipedia. If the check can’t decide, the other players vote: it passes if more than half say
				yes (with 2 players, the other player decides). Friends &amp; Family is voted on and must be unanimous.
			</p>
		</section>
	</div>

	<div class="actions">
		{#if isHost}
			<button type="button" class="btn btn-light start" disabled={!canStart} onclick={() => send({ t: 'start' })}>
				Start the game
			</button>
			{#if !canStart}<p>You need at least {CONFIG.minPlayers} players to start.</p>{/if}
		{:else}
			<p>Waiting for the host to start the game…</p>
		{/if}
		<button type="button" class="btn btn-ghost" onclick={onleave}>Leave room</button>
	</div>
</div>

<style>
	.test-badge {
		display: inline-block;
		margin: 4px 0 0;
		padding: 2px 10px;
		border-radius: 999px;
		background: #fff;
		color: var(--color-danger);
		border: 2px solid var(--color-danger);
		font-weight: var(--weight-bold);
		font-size: var(--text-sm);
		letter-spacing: 0.08em;
	}
	.lobby {
		max-width: 60rem;
		margin: 0 auto;
		padding: var(--space-4) var(--space-4) var(--space-12);
		display: grid;
		gap: var(--space-4);
	}
	.head {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-4) var(--space-8);
		align-items: end;
		justify-content: space-between;
	}
	.label {
		margin: 0;
		font-weight: var(--weight-semibold);
		opacity: 0.85;
	}
	.code {
		margin: 0;
		font-size: clamp(2.5rem, 8vw, 4rem);
		letter-spacing: 0.12em;
		line-height: 1;
	}
	.share {
		flex: 1 1 22rem;
		max-width: 32rem;
		display: grid;
		gap: 4px;
	}
	.share-row {
		display: flex;
		gap: 8px;
	}
	.share-row .input {
		flex: 1;
	}

	.columns {
		display: grid;
		gap: var(--space-4);
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 24rem), 1fr));
	}
	.panel h2 {
		margin: 0 0 var(--space-3);
		font-size: var(--text-xl);
	}

	ol {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 8px;
	}
	.seat {
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 44px;
		padding: 6px 10px;
		border-radius: 12px;
		border: 2px solid var(--colour);
		background: color-mix(in srgb, var(--colour) 22%, #fff);
	}
	.seat.empty {
		border-style: dashed;
		background: #fafafa;
	}
	.dot {
		flex: none;
		width: 26px;
		height: 26px;
		border-radius: 50%;
		background: var(--colour);
		border: 2px solid #000;
	}
	.seat.empty .dot {
		border-style: dashed;
		border-color: #999;
	}
	.name {
		flex: 1;
		font-weight: var(--weight-semibold);
		overflow-wrap: anywhere;
	}
	.host {
		margin-left: 6px;
		font-size: var(--text-sm);
		color: #7a5c00;
	}
	.status {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}
	.status::before {
		content: '';
		width: 10px;
		height: 10px;
		border-radius: 50%;
		background: #999;
		border: 1px solid #000;
	}
	.status.on::before {
		background: #3ddc5a;
	}

	.my-colour {
		margin-top: var(--space-4);
		display: grid;
		gap: 6px;
	}
	.colours {
		display: flex;
		gap: 8px;
	}
	.swatch {
		width: 40px;
		height: 40px;
		border-radius: 50%;
		border: 2px solid #000;
		padding: 0;
		cursor: pointer;
	}
	.swatch[aria-checked='true'] {
		outline: 3px solid var(--color-ink);
		outline-offset: 2px;
	}
	.swatch:disabled {
		opacity: 0.25;
		cursor: not-allowed;
	}
	.swatch:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}

	fieldset {
		border: 0;
		padding: 0;
		margin: 0 0 var(--space-3);
		display: grid;
		gap: var(--space-3);
	}
	.check {
		display: flex;
		gap: var(--space-2);
		align-items: flex-start;
	}
	.check input {
		width: 20px;
		height: 20px;
		margin-top: 3px;
		accent-color: var(--color-table);
	}
	.settings > p {
		margin: 0 0 var(--space-3);
	}
	.small {
		font-size: var(--text-sm);
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-3) var(--space-4);
	}
	.actions p {
		margin: 0;
		font-weight: var(--weight-semibold);
	}
	.start {
		font-size: var(--text-lg);
		padding: 0 var(--space-8);
	}
</style>
