<script lang="ts">
	// A hot-seat game in progress: the rules run here in the browser, and the
	// Accept / Reject buttons stand in for the name check.
	import Table from './Table.svelte';
	import { CATEGORY_HINTS } from '../../../shared/config';
	import {
		actingPlayerId,
		canPlayWildcard,
		chooseCategory,
		currentPlayerId,
		draw,
		playWildcard,
		pick,
		resolveCheck,
		submitName,
		tick,
		viewFor,
		type Ctx,
		type GameState,
		type MapData,
		type Outcome,
	} from '../../../shared/engine';

	interface Props {
		game: GameState;
		map: MapData;
		countryNames: Record<string, string>;
		onchange: (next: GameState) => void;
		onquit: () => void;
	}
	let { game, map, countryNames, onchange, onquit }: Props = $props();

	let now = $state(Date.now());
	let message = $state<string | null>(null);
	const ctx = (): Ctx => ({ map, rng: Math.random, now: Date.now() });

	// Moves the game clock and the answer timer on (time-outs, the end of the game).
	$effect(() => {
		const timer = setInterval(() => {
			now = Date.now();
			const next = tick(game, ctx());
			if (next !== game) onchange(next);
		}, 250);
		return () => clearInterval(timer);
	});

	// A new turn clears the last warning.
	let lastTurn = 0;
	$effect(() => {
		if (game.turn !== lastTurn) {
			lastTurn = game.turn;
			message = null;
		}
	});

	function run(outcome: Outcome) {
		message = outcome.error ? outcome.error.message : null;
		if (outcome.state !== game) onchange(outcome.state);
	}
	/** Whoever acts now: the answering player (a Back-Up try) or the turn player. */
	const me = () => actingPlayerId(game);

	// The Back-Up pause: on one screen, a button for each player who can play Back-Up now.
	const backUpPlayers = $derived(
		game.step.name === 'backup' ? game.players.filter((p) => canPlayWildcard(game, p.id, 'back-up', map, now) === null).map((p) => p.id) : [],
	);

	function confirmQuit() {
		if (game.step.name === 'over' || confirm('Quit this game? It can’t be resumed.')) onquit();
	}

	const country = (code: string) => countryNames[code] ?? code;
</script>

<!-- One screen for everyone: show the hand of whoever is playing, the others only as a count (2.6). -->
<Table
	game={viewFor(game, currentPlayerId(game))}
	{map}
	{countryNames}
	{now}
	{message}
	ondraw={() => run(draw(game, me(), ctx()))}
	onpick={(code) => run(pick(game, me(), code, ctx()))}
	onname={(person) => run(submitName(game, me(), person, ctx()))}
	onplay={(playerId, wildcard) => run(playWildcard(game, playerId, wildcard, ctx()))}
	oncategory={(category) => run(chooseCategory(game, currentPlayerId(game), category, ctx()))}
	{backUpPlayers}
>
	{#snippet actions()}
		<button type="button" class="btn btn-ghost" onclick={confirmQuit}>Quit game</button>
	{/snippet}

	{#snippet check()}
		{#if game.step.name === 'check'}
			{#if game.step.category === 'friends-family'}
				<h2>Does everyone know {game.step.person}?</h2>
				<p class="muted">Friends &amp; Family: the answer only counts if every other player knows this person.</p>
			{:else}
				<h2>{game.step.person}</h2>
				<p class="muted">
					Is {game.step.person}
					{CATEGORY_HINTS[game.step.category].toLowerCase()} from {country(game.step.country)}? (Stands in for the Wikipedia
					check, which comes later.)
				</p>
			{/if}
			<div class="buttons">
				<button type="button" class="btn btn-accept" onclick={() => run(resolveCheck(game, me(), true, ctx()))}>✓ Accept</button>
				<button type="button" class="btn btn-reject" onclick={() => run(resolveCheck(game, me(), false, ctx()))}>✗ Reject</button>
			</div>
		{/if}
	{/snippet}

	{#snippet over()}
		<button type="button" class="btn btn-primary btn-block" onclick={onquit}>New game</button>
	{/snippet}
</Table>
