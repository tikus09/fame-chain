<script lang="ts">
	// The /board test page: pick a player colour, click countries to claim them
	// (click your own country again to give it back), like board-preview.html.
	// "Only countries next to mine" shows the <Board selectable> highlight.
	import Board from './Board.svelte';

	interface Props {
		/** Country code → neighbouring codes (land borders and sea routes), from countries.json. */
		neighbours: Record<string, string[]>;
	}
	let { neighbours }: Props = $props();

	// Player colours in seat order (AGENTS.md).
	const PLAYERS = [
		{ name: 'Player 1', colour: '#BAE5B7' },
		{ name: 'Player 2', colour: '#F2A160' },
		{ name: 'Player 3', colour: '#E5B4C7' },
		{ name: 'Player 4', colour: '#D9153B' },
		{ name: 'Player 5', colour: '#4DC6BF' },
	];

	let current = $state(0);
	/** Country code → player index. */
	let claims = $state<Record<string, number>>({});
	let nextToMine = $state(false);

	const owners = $derived(Object.fromEntries(Object.entries(claims).map(([code, p]) => [code, PLAYERS[p].colour])));
	const ownerNames = $derived(Object.fromEntries(Object.entries(claims).map(([code, p]) => [code, PLAYERS[p].name])));
	const tally = $derived(PLAYERS.map((_, i) => Object.values(claims).filter((p) => p === i).length));

	// Free countries next to one the current player owns; anywhere if they own none yet
	// (rulebook 4.2 and 4.3). Just for this test page: the real rules come in Phase 3.
	const selectable = $derived.by(() => {
		if (!nextToMine) return undefined;
		const mine = Object.keys(claims).filter((code) => claims[code] === current);
		const free = (code: string) => !(code in claims);
		if (mine.length === 0) return Object.keys(neighbours).filter(free);
		return [...new Set(mine.flatMap((code) => neighbours[code] ?? []))].filter(free);
	});

	function pick(code: string) {
		if (claims[code] === current) {
			const { [code]: _, ...rest } = claims;
			claims = rest;
		} else {
			claims = { ...claims, [code]: current };
		}
	}
</script>

<div class="tools">
	<div class="players" role="group" aria-label="Player">
		{#each PLAYERS as player, i (player.colour)}
			<button type="button" class="chip" aria-pressed={current === i} onclick={() => (current = i)}>
				<i style:background={player.colour}></i>
				<b>{player.name}</b>
			</button>
		{/each}
	</div>
	<label class="toggle">
		<input type="checkbox" bind:checked={nextToMine} />
		Only countries next to mine
	</label>
</div>

<Board {owners} {ownerNames} {selectable} onpick={pick} />

<section class="score">
	<div class="card">
		<h2>Countries claimed</h2>
		{#each PLAYERS as player, i (player.colour)}
			<div class="row">
				<i style:background={player.colour}></i>
				<span>{player.name}</span>
				<b>{tally[i]}</b>
			</div>
		{/each}
		<button type="button" class="reset" onclick={() => (claims = {})}>Clear the board</button>
	</div>
	<div class="card">
		<h2>How to use it</h2>
		<p>
			Pick a player, then click countries to claim them. Click your own country again to give it back. Drag to
			move, scroll or pinch to zoom, and click a circle to zoom into its gold box.
		</p>
	</div>
</section>

<style>
	.tools {
		display: flex;
		flex-wrap: wrap;
		gap: 10px 20px;
		align-items: center;
		margin-bottom: 12px;
	}
	.players {
		display: flex;
		gap: 8px;
		flex-wrap: wrap;
	}
	.chip {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 44px;
		padding: 4px 12px 4px 6px;
		border-radius: 24px;
		border: 2px solid transparent;
		background: var(--color-panel-dim);
		color: #fff;
		cursor: pointer;
	}
	.chip i {
		width: 30px;
		height: 30px;
		border-radius: 50%;
		border: 2px solid #000;
		display: block;
	}
	.chip b {
		font-weight: 600;
	}
	.chip[aria-pressed='true'] {
		border-color: #fff;
		background: #000;
	}
	.chip:focus-visible,
	.reset:focus-visible,
	.toggle input:focus-visible {
		outline: 3px solid #fff;
		outline-offset: 2px;
	}

	.toggle {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-height: 44px;
		font-weight: 600;
		cursor: pointer;
	}
	.toggle input {
		width: 22px;
		height: 22px;
		accent-color: #000;
	}

	.score {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 230px), 1fr));
		gap: 12px;
		padding: 16px 0 32px;
	}
	.card {
		background: var(--color-panel-dim);
		border-radius: 16px;
		padding: 14px 16px;
	}
	.card h2 {
		margin: 0 0 6px;
		font-size: 18px;
		font-weight: 600;
	}
	.card p {
		margin: 0;
		color: #ffd0e6;
		font-size: 15px;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 10px;
		margin: 4px 0;
	}
	.row i {
		width: 18px;
		height: 18px;
		border-radius: 50%;
		border: 2px solid #000;
		flex: none;
	}
	.row span {
		flex: 1;
	}
	.row b {
		font-size: 20px;
	}
	.reset {
		margin-top: 10px;
		min-height: 44px;
		border-radius: 22px;
		border: 2px solid #fff;
		background: transparent;
		color: #fff;
		padding: 0 16px;
		cursor: pointer;
	}
</style>
