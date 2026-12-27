<script lang="ts">
	// The shop (rulebook 9.6), opened with a button on your turn in Slow-paced and
	// Infinite. Every item shows its price; Buy is only active when the rules allow it
	// right now (the server checks again). Reinforcements are bought in the duel panel.
	import { CONFIG } from '../../../shared/config';
	import {
		DEFENCES,
		UPGRADES,
		defenceTargets,
		shopPrice,
		shopProblem,
		type DefenceId,
		type GameView,
		type ShopItemId,
	} from '../../../shared/engine';
	import { SHOP_INFO } from './shop-info';

	interface Props {
		game: GameView;
		/** Whose turn it is (the shopper). */
		playerId: string;
		/** "Your" or "Anna's" (one screen). */
		owner: string;
		country: (code: string) => string;
		onbuy: (item: ShopItemId, country?: string) => void;
	}
	let { game, playerId, owner, country, onbuy }: Props = $props();

	const TURN_ITEMS: ShopItemId[] = ['wildcard', 're-roll', 'extra-time'];
	const ALL: ShopItemId[] = [...TURN_ITEMS, ...UPGRADES, ...DEFENCES];
	const fame = $derived(game.players.find((p) => p.id === playerId)?.fame ?? 0);
	const owned = $derived(game.players.find((p) => p.id === playerId)?.upgrades ?? []);
	const anyNow = $derived(ALL.some((item) => shopProblem(game, playerId, item) === null));
	let open = $state(false);
	/** The country chosen for each defence. */
	let where = $state<Partial<Record<DefenceId, string>>>({});
	const targetsFor = (d: DefenceId) => defenceTargets(game, playerId, d);
	const chosen = (d: DefenceId) => (where[d] && targetsFor(d).includes(where[d]!) ? where[d]! : targetsFor(d)[0]);
</script>

{#snippet item(id: ShopItemId)}
	{@const why = owned.includes(id as never) ? 'You have it.' : shopProblem(game, playerId, id)}
	<li class:off={why !== null}>
		<span class="icon" aria-hidden="true">{SHOP_INFO[id].icon}</span>
		<span class="about">
			<b>{SHOP_INFO[id].name}</b>
			<span class="text">{SHOP_INFO[id].text}</span>
			{#if (DEFENCES as readonly string[]).includes(id) && targetsFor(id as DefenceId).length > 0 && why === null}
				<label class="where">
					<span>On</span>
					<select class="input" value={chosen(id as DefenceId)} onchange={(e) => (where[id as DefenceId] = e.currentTarget.value)}>
						{#each targetsFor(id as DefenceId) as code (code)}
							<option value={code}>{country(code)}</option>
						{/each}
					</select>
				</label>
			{/if}
			{#if why}<span class="why">{why}</span>{/if}
		</span>
		<button
			type="button"
			class="btn btn-primary buy"
			disabled={why !== null}
			onclick={() => onbuy(id, (DEFENCES as readonly string[]).includes(id) ? chosen(id as DefenceId) : undefined)}
		>
			⭐ {shopPrice(id)}
		</button>
	</li>
{/snippet}

<details class="shop" bind:open>
	<summary>
		<span>🛒 Shop</span>
		<span class="have">{owner} Fame: <b>⭐ {fame}</b></span>
		{#if anyNow && !open}<span class="dot" title="Something can be bought now" aria-label="(something can be bought now)"></span>{/if}
	</summary>
	<h4>This turn</h4>
	<ul>
		{#each TURN_ITEMS as id (id)}{@render item(id)}{/each}
	</ul>
	<h4>Army upgrades <small>(kept for the game)</small></h4>
	<ul>
		{#each UPGRADES as id (id)}{@render item(id)}{/each}
	</ul>
	<h4>Defences <small>(one country, one level at a time)</small></h4>
	<ul>
		{#each DEFENCES as id (id)}{@render item(id)}{/each}
	</ul>
	<p class="later">Reinforcements ({CONFIG.reinforcementsFame} Fame, 1 extra skip) are bought during a duel for your country.</p>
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
	h4 {
		margin: 4px 12px 0;
		font-size: var(--text-sm);
	}
	h4 small {
		font-weight: var(--weight-regular);
		color: var(--color-ink-muted);
	}
	.where {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		margin-top: 2px;
	}
	.where select {
		padding: 2px 6px;
		min-height: 0;
		max-width: 12rem;
	}
	.later {
		margin: 0;
		padding: 0 12px 8px;
		font-size: 12px;
		color: var(--color-ink-muted);
	}
</style>
