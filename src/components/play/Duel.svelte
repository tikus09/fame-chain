<script lang="ts">
	// A duel in progress (rulebook 7.4, 9.5), shown to everyone: who attacks what, the
	// category, every answer so far, the defender's skips, and (for the players in it)
	// Give up and Reinforcements. The answer box and timer come from the table.
	import { CATEGORY_NAMES, CONFIG } from '../../../shared/config';
	import { shopProblem, type GameView } from '../../../shared/engine';
	import { DEFENCE_NAMES } from './shop-info';

	interface Props {
		game: GameView;
		/** Who is looking (null: one screen for everyone). */
		me: string | null;
		nameOf: (playerId: string) => string;
		country: (code: string) => string;
		ongiveup: (playerId: string) => void;
		onreinforce: (playerId: string) => void;
	}
	let { game, me, nameOf, country, ongiveup, onreinforce }: Props = $props();

	const a = $derived(game.attack!);
	const step = $derived(game.step);
	const actor = $derived(step.name === 'name' || step.name === 'check' ? step.actor : undefined);
	const level = $derived(game.defences?.[a.country] ?? 0);
	const reinforceWhy = $derived(shopProblem(game, a.defender, 'reinforcements'));
	const canGiveUp = $derived(step.name === 'name' && !!actor && (me === null || me === actor));
	const isDefender = $derived(me === null || me === a.defender);
</script>

<section class="duel" aria-label="Duel">
	<p class="who">
		<b>{nameOf(a.attacker)}</b> ⚔️ <b>{nameOf(a.defender)}</b> for <b>{country(a.country)}</b>{a.category ? ` · ${CATEGORY_NAMES[a.category]}` : ''}
	</p>
	<p class="small">
		{level > 0 ? `${DEFENCE_NAMES[level]} on ${country(a.country)} · ` : ''}{nameOf(a.defender)} has <b>{a.skips}</b>
		{a.skips === 1 ? 'skip' : 'skips'} left{a.reinforced ? ' (Reinforcements sent)' : ''}.
		{#if actor}<b>{nameOf(actor)}’s go.</b>{/if}
	</p>
	{#if a.names.length > 0}
		<ol class="names">
			{#each a.names as n, i (i)}
				<li class:attacker={n.player === a.attacker}>
					<span class="by">{nameOf(n.player)}</span>
					{#if n.skipped}<i>skipped</i>{:else}{n.person}{/if}
				</li>
			{/each}
		</ol>
	{/if}
	<div class="buttons">
		{#if canGiveUp && actor}
			<button type="button" class="btn btn-ghost-dark" onclick={() => ongiveup(actor)}>
				Give up this go{me === null ? ` (${nameOf(actor)})` : ''}
			</button>
		{/if}
		{#if isDefender && !a.reinforced}
			<button
				type="button"
				class="btn btn-ghost-dark"
				disabled={reinforceWhy !== null}
				title={reinforceWhy ?? '1 extra skip for this duel'}
				onclick={() => onreinforce(a.defender)}
			>
				🪖 Reinforcements ⭐ {CONFIG.reinforcementsFame}{me === null ? ` (${nameOf(a.defender)})` : ''}
			</button>
		{/if}
	</div>
	{#if canGiveUp && actor === a.defender && a.skips > 0}
		<p class="muted small">A wrong answer, running out of time or giving up uses a skip instead of losing.</p>
	{/if}
</section>

<style>
	.duel {
		border: 2px solid #d9153b;
		border-radius: 12px;
		padding: 8px 12px;
		display: grid;
		gap: 6px;
		background: #fff5f6;
	}
	p {
		margin: 0;
	}
	.small {
		font-size: var(--text-sm);
	}
	.names {
		margin: 0;
		padding-left: 1.6em;
		font-size: var(--text-sm);
		display: grid;
		gap: 2px;
		max-height: 8rem;
		overflow-y: auto;
	}
	.by {
		font-weight: var(--weight-semibold);
		margin-right: 4px;
	}
	.by::after {
		content: ':';
	}
	.attacker .by {
		color: #a10f2c;
	}
	.buttons {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.btn-ghost-dark {
		background: #fff;
		border: 2px solid var(--color-line-strong);
		color: var(--color-ink);
	}
</style>
