<script lang="ts">
	// One player's place at the table: name in their colour, their empire, their
	// wildcards, and their names box (rulebook 1.6: everyone can see it).
	import { CONFIG, WILDCARD_NAMES } from '../../../shared/config';
	import type { FameIncome, PlayerView } from '../../../shared/engine';
	import { SHOP_INFO } from './shop-info';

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
		/** Slow-paced and Infinite (section 9): what they'd collect at the start of their next turn. Leave out with no Fame. */
		income?: FameIncome | null;
		/** 4.8: the Passages this player holds, e.g. "Ben (2 turns)". */
		passages?: string[];
		/** 5.3 Empire Score (stars and continents count). */
		score?: number;
		/** Section 8: their ally, and the allies' combined chain (8.3). */
		ally?: { name: string; colour: string; chain: number } | null;
	}
	let { player, countries, chain, active, order, online, isMe = false, income = null, passages = [], score, ally = null }: Props = $props();

	// A short "+4" / "−3" pop whenever this player's Fame changes.
	let pop = $state<{ delta: number; key: number } | null>(null);
	// Plain variables (not state), so this effect only reruns when the Fame changes.
	let previous: number | null = null;
	let pops = 0;
	$effect(() => {
		const fame = player.fame;
		if (previous === null || fame === previous) {
			previous = fame;
			return;
		}
		pops += 1;
		pop = { delta: fame - previous, key: pops };
		previous = fame;
		const timer = setTimeout(() => (pop = null), 1600);
		return () => clearTimeout(timer);
	});
	const incomeTitle = $derived.by(() => {
		if (!income) return '';
		if (income.embargoed) return 'Embargo: no Fame at the start of their next turn';
		const parts = [`${income.countries} for countries`, `${income.chain} for the chain`];
		if (income.continents) parts.push(`${income.continents} for continents`);
		if (income.attacks) parts.push(`${income.attacks} for attacks won`);
		if (income.defences) parts.push(`${income.defences} for defences won`);
		if (income.lostAll) parts.push(`${income.lostAll} for losing every country`);
		return `Next turn: +${income.total} Fame (${parts.join(', ')})`;
	});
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
		{#if score !== undefined}<span title="Empire Score (5.3): 1 per country, 2 for starred ones, plus whole continents">score <b>{score}</b></span>{/if}
		<span class="order">#{order} in turn order</span>
	</p>
	{#if income}
		<!-- Fame (section 9), with a short animation when it changes -->
		<p class="fame-row">
			<span class="fame" title={incomeTitle} aria-label="{player.fame} Fame. {incomeTitle}">
				{#key pop?.key}<span class="fame-value" class:bump={!!pop}>⭐ {player.fame}</span>{/key}
				<span class="fame-label">Fame</span>
				{#if pop}
					{#key pop.key}
						<span class="pop" class:minus={pop.delta < 0} aria-hidden="true">{pop.delta > 0 ? '+' : '−'}{Math.abs(pop.delta)}</span>
					{/key}
				{/if}
			</span>
			{#if income.embargoed}
				<span class="tag embargo" title="Embargo: no Fame at the start of their next turn">🚫 Embargo</span>
			{:else}
				<span class="next" title={incomeTitle}>+{income.total} next turn</span>
			{/if}
		</p>
	{/if}
	{#if player.upgrades?.length}
		<!-- 9.3 army upgrades -->
		<p class="upgrades" aria-label="Army upgrades: {player.upgrades.map((u) => SHOP_INFO[u].name).join(', ')}">
			{#each player.upgrades as u (u)}
				<span class="upgrade" title="{SHOP_INFO[u].name}: {SHOP_INFO[u].text}">{SHOP_INFO[u].icon} {SHOP_INFO[u].name}</span>
			{/each}
		</p>
	{/if}
	{#if ally}
		<!-- Section 8: the alliance, and how far the shared chain is from the 15 that wins together (8.3) -->
		<p class="tag ally" style:--ally={ally.colour} title="Allies can’t attack, Revolution, Swap or Sabotage each other; their countries count as connected; a shared chain of {CONFIG.allianceWinChain} wins together when the time runs out">
			🤝 Allied with <span class="ally-dot" aria-hidden="true"></span><b>{ally.name}</b> · shared chain {ally.chain}/{CONFIG.allianceWinChain}
		</p>
	{/if}
	{#each passages as passage (passage)}
		<p class="tag passage" title="Passage (4.8): may claim on the other side of these countries">🚪 Passage through {passage}</p>
	{/each}
	{#if player.handSize > 0}
		<!-- Your own wildcards by name; everyone else's only as a count (2.6: hands are secret). -->
		<p class="hand" title="Wildcards in hand">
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
	.fame-row {
		margin: 0;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 10px;
		font-size: var(--text-sm);
	}
	.fame {
		position: relative;
		display: inline-flex;
		align-items: baseline;
		gap: 4px;
		background: #fff;
		color: var(--color-ink);
		border: 2px solid var(--color-gold);
		border-radius: 999px;
		padding: 0 10px;
	}
	.fame-value {
		display: inline-block;
		font-weight: var(--weight-bold);
		font-variant-numeric: tabular-nums;
	}
	.fame-value.bump {
		animation: bump 0.45s ease-out;
	}
	.fame-label {
		font-size: 12px;
	}
	.pop {
		position: absolute;
		right: -6px;
		top: -4px;
		font-weight: var(--weight-bold);
		color: #1a7f2a;
		background: #fff;
		border-radius: 999px;
		padding: 0 6px;
		box-shadow: 0 2px 6px rgb(0 0 0 / 0.3);
		pointer-events: none;
		animation: pop 1.6s ease-out forwards;
	}
	.pop.minus {
		color: var(--color-danger);
	}
	@keyframes pop {
		0% {
			opacity: 0;
			transform: translateY(4px) scale(0.8);
		}
		15% {
			opacity: 1;
			transform: translateY(-8px) scale(1.1);
		}
		70% {
			opacity: 1;
			transform: translateY(-14px) scale(1);
		}
		100% {
			opacity: 0;
			transform: translateY(-20px);
		}
	}
	@keyframes bump {
		40% {
			transform: scale(1.25);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.pop,
		.fame-value.bump {
			animation: none;
		}
	}
	.upgrades {
		margin: 0;
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}
	.upgrade {
		font-size: 12px;
		font-weight: var(--weight-semibold);
		background: rgb(0 0 0 / 0.25);
		border-radius: 999px;
		padding: 0 8px;
	}
	.next {
		opacity: 0.85;
	}
	.tag {
		margin: 0;
		font-size: 12px;
		font-weight: var(--weight-semibold);
	}
	.ally {
		display: flex;
		align-items: center;
		gap: 4px;
		background: #fff;
		color: var(--color-ink);
		border: 2px dashed #b89d33;
		border-radius: 999px;
		padding: 0 8px;
	}
	.ally-dot {
		width: 10px;
		height: 10px;
		border-radius: 50%;
		background: var(--ally);
		border: 1px solid #000;
	}
	.embargo {
		background: #fff;
		color: var(--color-danger);
		border-radius: 999px;
		padding: 0 8px;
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
