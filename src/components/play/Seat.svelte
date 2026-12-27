<script lang="ts">
	// One player's place at the table: name in their colour, their empire, their
	// wildcards, and their names box (rulebook 1.6: everyone can see it).
	import { WILDCARD_NAMES } from '../../../shared/config';
	import type { PlayerView } from '../../../shared/engine';

	interface Props {
		/** As this screen may see them: other players' wildcards are hidden (rulebook 2.6). */
		player: PlayerView;
		countries: number;
		chain: number;
		active: boolean;
		/** Position in the turn order, from 1. */
		order: number;
		/** Online rooms: connected or not. Leave out on the hot-seat screen. */
		online?: boolean;
		/** This seat belongs to whoever is looking. */
		isMe?: boolean;
	}
	let { player, countries, chain, active, order, online, isMe = false }: Props = $props();
</script>

<section
	class="seat"
	class:active
	class:offline={online === false}
	style:--colour={player.colour}
	aria-label="{player.name}{isMe ? ' (you)' : ''}{active ? ', playing now' : ''}{online === false ? ', offline' : ''}"
>
	<header>
		<span class="dot" aria-hidden="true"></span>
		<h2>{player.name}{#if isMe}<span class="you"> (you)</span>{/if}</h2>
		{#if online !== undefined}
			<span class="status" class:on={online} title={online ? 'Online' : 'Offline'}>{online ? 'online' : 'offline'}</span>
		{/if}
		{#if active}<span class="badge">Playing</span>{/if}
	</header>
	<p class="stats">
		<span><b>{countries}</b> {countries === 1 ? 'country' : 'countries'}</span>
		<span>chain <b>{chain}</b></span>
		<span class="order">#{order} in turn order</span>
	</p>
	{#if player.handSize > 0}
		<!-- Your own wildcards by name; everyone else's only as a count (2.6: hands are secret). -->
		<p class="hand" title="Wildcards in hand (playing them comes in a later phase)">
			🃏 {player.hand
				? player.hand.map((w) => WILDCARD_NAMES[w]).join(', ')
				: `${player.handSize} ${player.handSize === 1 ? 'wildcard' : 'wildcards'}`}
		</p>
	{/if}
	<div class="names" aria-label="Names box">
		{#if player.names.length === 0}
			<span class="empty">No names yet</span>
		{:else}
			<ol>
				{#each player.names as name, i (i)}
					<li>{name}</li>
				{/each}
			</ol>
		{/if}
	</div>
</section>

<style>
	.seat {
		background: var(--color-panel-dim);
		border: 3px solid rgb(0 0 0 / 0.35);
		border-radius: 16px;
		padding: 10px 12px 12px;
		display: grid;
		gap: 6px;
		min-width: 0;
	}
	.seat.active {
		border-color: var(--color-gold);
		box-shadow:
			0 0 0 3px var(--colour),
			0 6px 18px rgb(0 0 0 / 0.35);
	}
	header {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
	}
	.dot {
		flex: none;
		width: 22px;
		height: 22px;
		border-radius: 50%;
		background: var(--colour);
		border: 2px solid #000;
	}
	h2 {
		margin: 0;
		font-size: var(--text-lg);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.seat.offline {
		opacity: 0.75;
	}
	.you {
		margin-left: 4px;
		font-weight: var(--weight-regular);
		font-size: var(--text-sm);
	}
	/* Online / offline, with a dot so it doesn't rely on colour alone. */
	.status {
		flex: none;
		display: inline-flex;
		align-items: center;
		gap: 4px;
		font-size: 12px;
		opacity: 0.9;
	}
	.status::before {
		content: '';
		width: 9px;
		height: 9px;
		border-radius: 50%;
		background: #999;
		border: 1px solid #000;
	}
	.status.on::before {
		background: #3ddc5a;
	}
	.badge {
		margin-left: auto;
		flex: none;
		background: var(--color-gold);
		color: #000;
		font-size: var(--text-sm);
		font-weight: var(--weight-bold);
		padding: 1px 8px;
		border-radius: 999px;
	}
	.stats {
		margin: 0;
		display: flex;
		flex-wrap: wrap;
		gap: 2px 12px;
		font-size: var(--text-sm);
	}
	.order {
		opacity: 0.8;
	}
	.hand {
		margin: 0;
		font-size: var(--text-sm);
	}
	/* The names box: the light grey text box from the mockup. */
	.names {
		background: #d9d9d9;
		color: #1a1a1a;
		border-radius: 6px;
		padding: 6px 10px;
		min-height: 3.2rem;
		max-height: 9rem;
		overflow-y: auto;
		font-size: var(--text-sm);
	}
	.names ol {
		margin: 0;
		padding-left: 1.4em;
	}
	.empty {
		color: #555;
	}
</style>
