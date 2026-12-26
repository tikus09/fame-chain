<script lang="ts">
	// The /play page: set up a hot-seat game, then play it at the table.
	// The game is saved in this browser after every move, so a refresh doesn't lose it.
	import { onMount } from 'svelte';
	import Setup from './Setup.svelte';
	import HotSeatGame from './HotSeatGame.svelte';
	import type { GameState, MapData } from '../../../shared/engine';

	interface Props {
		map: MapData;
		countryNames: Record<string, string>;
		firstName?: string;
	}
	let { map, countryNames, firstName = '' }: Props = $props();

	const KEY = 'fame-chain:hotseat';
	let game = $state<GameState | null>(null);
	let saved = $state<GameState | null>(null);
	let ready = $state(false);

	onMount(() => {
		try {
			const raw = localStorage.getItem(KEY);
			const parsed = raw ? (JSON.parse(raw) as GameState) : null;
			if (parsed && parsed.step?.name !== 'over') saved = parsed;
		} catch {
			// No storage (private window, blocked): just start fresh.
		}
		ready = true;
	});

	function save(next: GameState | null) {
		try {
			if (next) localStorage.setItem(KEY, JSON.stringify(next));
			else localStorage.removeItem(KEY);
		} catch {
			// Saving is a convenience; the game works without it.
		}
	}

	function update(next: GameState) {
		game = next;
		save(next);
	}

	function quit() {
		game = null;
		saved = null;
		save(null);
	}
</script>

{#if game}
	<HotSeatGame {game} {map} {countryNames} onchange={update} onquit={quit} />
{:else if ready && saved}
	<div class="resume panel">
		<h1>Carry on?</h1>
		<p>
			There’s an unfinished game in this browser:
			{saved.players.map((p) => p.name).join(', ')}.
		</p>
		<div class="buttons">
			<button type="button" class="btn btn-primary" onclick={() => update(saved!)}>Resume the game</button>
			<button type="button" class="btn btn-ghost" onclick={quit}>Start a new one</button>
		</div>
	</div>
{:else if ready}
	<Setup {firstName} onstart={update} />
{/if}

<style>
	.resume {
		max-width: 30rem;
		margin: var(--space-8) auto;
		display: grid;
		gap: var(--space-3);
	}
	.resume h1 {
		margin: 0;
		font-size: var(--text-2xl);
	}
	.resume p {
		margin: 0;
	}
	.buttons {
		display: flex;
		gap: var(--space-3);
		flex-wrap: wrap;
	}
</style>
