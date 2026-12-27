<script lang="ts">
	// Hot-seat setup: 2–5 players with names and colours, and the room settings (rulebook section 10).
	import { CONFIG } from '../../../shared/config';
	import { createGame, DEFAULT_SETTINGS, type GameState, type Settings } from '../../../shared/engine';

	interface Props {
		/** Name for player 1 (the logged-in player's display name, if any). */
		firstName?: string;
		onstart: (state: GameState) => void;
	}
	let { firstName = '', onstart }: Props = $props();

	const COLOUR_NAMES = ['Mint', 'Orange', 'Pink', 'Red', 'Teal'];

	// svelte-ignore state_referenced_locally
	let players = $state<{ name: string; colour: string }[]>([
		{ name: firstName, colour: CONFIG.playerColours[0] },
		{ name: '', colour: CONFIG.playerColours[1] },
	]);
	let settings = $state<Settings>({ ...DEFAULT_SETTINGS });
	let error = $state<string | null>(null);

	function addPlayer() {
		const free = CONFIG.playerColours.find((c) => !players.some((p) => p.colour === c)) ?? CONFIG.playerColours[0];
		players.push({ name: '', colour: free });
	}

	function start(event: SubmitEvent) {
		event.preventDefault();
		const result = createGame(
			players.map((p) => ({ ...p })),
			{ ...settings, timeLimitMinutes: Number(settings.timeLimitMinutes), answerSeconds: Number(settings.answerSeconds) },
			{ rng: Math.random, now: Date.now() },
		);
		if (result.error || !result.state) {
			error = result.error?.message ?? 'Could not start the game.';
			return;
		}
		onstart(result.state);
	}
</script>

<form class="setup panel" onsubmit={start}>
	<h1>New hot-seat game</h1>
	<p class="muted">Everyone plays on this screen, passing it round. Turn order is picked at random.</p>

	<fieldset>
		<legend>Players</legend>
		{#each players as player, i (i)}
			<div class="player-row">
				<label class="field">
					<span class="field-label">Player {i + 1}</span>
					<input class="input" bind:value={player.name} maxlength="20" required autocomplete="off" placeholder="Name" />
				</label>
				<div class="colours" role="radiogroup" aria-label="Colour for player {i + 1}">
					{#each CONFIG.playerColours as colour, c (colour)}
						{@const takenByOther = players.some((p, j) => j !== i && p.colour === colour)}
						<button
							type="button"
							class="swatch"
							role="radio"
							aria-checked={player.colour === colour}
							aria-label={COLOUR_NAMES[c]}
							title={takenByOther ? `${COLOUR_NAMES[c]} (taken)` : COLOUR_NAMES[c]}
							disabled={takenByOther}
							style:background={colour}
							onclick={() => (player.colour = colour)}
						></button>
					{/each}
				</div>
				{#if players.length > CONFIG.minPlayers}
					<button type="button" class="btn btn-ghost remove" onclick={() => players.splice(i, 1)} aria-label="Remove player {i + 1}">
						Remove
					</button>
				{/if}
			</div>
		{/each}
		{#if players.length < CONFIG.maxPlayers}
			<button type="button" class="btn btn-ghost" onclick={addPlayer}>+ Add a player</button>
		{/if}
	</fieldset>

	<fieldset class="settings">
		<legend>Room settings</legend>
		<label class="field">
			<span class="field-label">Time limit (minutes)</span>
			<input
				class="input"
				type="number"
				min={CONFIG.timeLimitMinutesMin}
				max={CONFIG.timeLimitMinutesMax}
				bind:value={settings.timeLimitMinutes}
				required
			/>
		</label>
		<label class="field">
			<span class="field-label">Answer timer</span>
			<select class="input" bind:value={settings.answerSeconds}>
				{#each CONFIG.answerSecondsOptions as seconds (seconds)}
					<option value={seconds}>{seconds} seconds</option>
				{/each}
			</select>
		</label>
		<label class="field">
			<span class="field-label">Attack style</span>
			<select class="input" bind:value={settings.attackStyle}>
				<option value="duel">Duel: take turns naming people (7.4)</option>
				<option value="blitz">Blitz: the attacker names {CONFIG.blitzCategories.length} people in {CONFIG.blitzSeconds} s (7.6)</option>
			</select>
		</label>
		<label class="check">
			<input type="checkbox" bind:checked={settings.friendsFamily} />
			<span>Friends &amp; Family cards <small class="muted">(off: drawn again, handy with strangers)</small></span>
		</label>
		<label class="check">
			<input type="checkbox" bind:checked={settings.freePlacement} />
			<span>Free placement <small class="muted">(claim any free country, not just next to yours)</small></span>
		</label>
		{#if CONFIG.testModeAvailable}
			<label class="check">
				<input type="checkbox" bind:checked={settings.testMode} />
				<span>Test mode <small class="muted">(everyone starts with one of each wildcard and {CONFIG.testModeFame} Fame, no peace period; not a real game)</small></span>
			</label>
		{/if}
	</fieldset>

	{#if error}
		<p class="alert alert-error" role="alert">{error}</p>
	{/if}

	<button type="submit" class="btn btn-primary btn-block">Start the game</button>
</form>

<style>
	.setup {
		max-width: 40rem;
		margin: var(--space-6) auto var(--space-12);
		display: grid;
		gap: var(--space-4);
	}
	h1 {
		margin: 0;
		font-size: var(--text-2xl);
	}
	.muted {
		margin: 0;
	}
	fieldset {
		border: 2px solid var(--color-line-strong);
		border-radius: var(--radius-control);
		padding: var(--space-3) var(--space-4) var(--space-4);
		margin: 0;
		display: grid;
		gap: var(--space-3);
	}
	legend {
		font-weight: var(--weight-bold);
		padding: 0 var(--space-2);
	}
	.player-row {
		display: flex;
		flex-wrap: wrap;
		align-items: end;
		gap: var(--space-3);
	}
	.player-row .field {
		flex: 1 1 12rem;
	}
	.colours {
		display: flex;
		gap: 6px;
		min-height: var(--tap-target);
		align-items: center;
	}
	.swatch {
		width: 36px;
		height: 36px;
		border-radius: 50%;
		border: 2px solid #000;
		cursor: pointer;
		padding: 0;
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
	.remove {
		color: var(--color-ink-muted);
	}
	.settings {
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
	}
	.check {
		display: flex;
		gap: var(--space-2);
		align-items: flex-start;
		grid-column: 1 / -1;
		cursor: pointer;
	}
	.check input {
		width: 20px;
		height: 20px;
		margin-top: 3px;
		accent-color: var(--color-table);
	}
</style>
