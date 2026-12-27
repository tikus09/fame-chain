<script lang="ts">
	// The shop (rulebook 9.6), opened with a button on your turn in Slow-paced and
	// Infinite. Every item shows its price; Buy is only active when the rules allow it
	// right now (the server checks again). Army upgrades and defences come with attacks.
	import { CONFIG } from '../../../shared/config';
	import { SHOP_ITEMS, shopPrice, shopProblem, type GameView, type ShopItemId } from '../../../shared/engine';

	interface Props {
		game: GameView;
		/** Whose turn it is (the shopper). */
		playerId: string;
		/** "Your" or "Anna's" (one screen). */
		owner: string;
		onbuy: (item: ShopItemId) => void;
	}
	let { game, playerId, owner, onbuy }: Props = $props();

	const ITEMS: Record<ShopItemId, { name: string; icon: string; text: string }> = {
		wildcard: { name: 'Wildcard', icon: '🃏', text: 'Draw from the wildcards only. Before you draw.' },
		're-roll': { name: 'Re-roll', icon: '🔄', text: 'Redraw your category, once this turn. Before you pick a country.' },
		'extra-time': { name: 'Extra time', icon: '⏱', text: `+${CONFIG.extraTimeSeconds} seconds for this turn’s answer.` },
	};
	const fame = $derived(game.players.find((p) => p.id === playerId)?.fame ?? 0);
	const anyNow = $derived(SHOP_ITEMS.some((item) => shopProblem(game, playerId, item) === null));
	let open = $state(false);
</script>

<details class="shop" bind:open>
	<summary>
		<span>🛒 Shop</span>
		<span class="have">{owner} Fame: <b>⭐ {fame}</b></span>
		{#if anyNow && !open}<span class="dot" title="Something can be bought now" aria-label="(something can be bought now)"></span>{/if}
	</summary>
	<ul>
		{#each SHOP_ITEMS as item (item)}
			{@const why = shopProblem(game, playerId, item)}
			<li class:off={why !== null}>
				<span class="icon" aria-hidden="true">{ITEMS[item].icon}</span>
				<span class="about">
					<b>{ITEMS[item].name}</b>
					<span class="text">{ITEMS[item].text}</span>
					{#if why}<span class="why">{why}</span>{/if}
				</span>
				<button type="button" class="btn btn-primary buy" disabled={why !== null} onclick={() => onbuy(item)}>
					⭐ {shopPrice(item)}
				</button>
			</li>
		{/each}
	</ul>
	<p class="later">Army upgrades, Navy and defences come with attacks.</p>
</details>

<style>
	.shop {
		border: 2px solid var(--color-gold);
		border-radius: 12px;
		background: #fffdf3;
		color: var(--color-ink);
	}
	summary {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 6px 12px;
		cursor: pointer;
		font-weight: var(--weight-bold);
	}
	summary:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
		border-radius: 10px;
	}
	.have {
		margin-left: auto;
		font-weight: var(--weight-regular);
		font-size: var(--text-sm);
	}
	.dot {
		width: 10px;
		height: 10px;
		border-radius: 50%;
		background: var(--cat-athletes);
		border: 1px solid #000;
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0 12px 4px;
		display: grid;
		gap: 6px;
	}
	li {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 6px 0;
		border-top: 1px solid #eee2b5;
	}
	li.off .about b,
	li.off .icon {
		opacity: 0.6;
	}
	.icon {
		font-size: var(--text-xl);
	}
	.about {
		flex: 1;
		display: grid;
		font-size: var(--text-sm);
		min-width: 0;
	}
	.text {
		color: var(--color-ink-muted);
	}
	.why {
		font-size: 12px;
		color: var(--color-ink-muted);
		font-style: italic;
	}
	.buy {
		flex: none;
		min-width: 4.5rem;
	}
	.later {
		margin: 0;
		padding: 0 12px 8px;
		font-size: 12px;
		color: var(--color-ink-muted);
	}
</style>
