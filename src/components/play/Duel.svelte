<script lang="ts">
	// A duel in progress (rulebook 7.4, 9.5), shown to everyone: who attacks what, the
	// category, every answer so far, the defender's skips, and (for the players in it)
	// Give up and Reinforcements. The answer box and timer come from the table.
	// A Blitz (7.6) shows the categories still to do instead. Allies can tag in (8.2).
	import { CATEGORY_NAMES, CONFIG, type Category } from '../../../shared/config';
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
		/** 8.2: the players this screen may tag in for their ally now. */
		tagPlayers: string[];
		ontagin: (playerId: string) => void;
		/** 7.6 Blitz: the attacker switches to another category. */
		onblitzcat: (category: Category) => void;
	}
	let { game, me, nameOf, country, ongiveup, onreinforce, tagPlayers, ontagin, onblitzcat }: Props = $props();

	const a = $derived(game.attack!);
	const step = $derived(game.step);
	const actor = $derived(step.name === 'name' || step.name === 'check' ? step.actor : undefined);
	const level = $derived(game.defences?.[a.country] ?? 0);
	const reinforceWhy = $derived(shopProblem(game, a.defender, 'reinforcements'));
	const canGiveUp = $derived(step.name === 'name' && !!actor && (me === null || me === actor));
	const isDefender = $derived(me === null || me === a.defender);
	const blitz = $derived(a.blitz);
	const current = $derived(step.name === 'name' || step.name === 'check' ? step.category : null);
	const isAttacker = $derived(step.name === 'name' && actor === a.attacker && (me === null || me === a.attacker));
</script>

<section class="duel" aria-label="Duel">
	<p class="who">
		<b>{nameOf(a.attacker)}</b> ⚔️ <b>{nameOf(a.defender)}</b> for <b>{country(a.country)}</b>{a.category ? ` · ${CATEGORY_NAMES[a.category]}` : ''}
	</p>
	{#if blitz}
		<p class="small">
			⚡ Blitz: {nameOf(a.attacker)} names one person for each category in {blitz.seconds} s{level > 0 || a.reinforced
				? ` (${CONFIG.blitzSecondsPerDefence} s less for each defence level${a.reinforced ? ' and Reinforcements' : ''}, at least ${CONFIG.blitzMinSeconds} s)`
				: ''}.
		</p>
		<ul class="blitz">
			{#each CONFIG.blitzCategories as c (c)}
				{@const done = blitz.done.includes(c)}
				<li class:done class:now={c === current && !done} style:--cat="var(--cat-{c})">
					{#if isAttacker && !done && c !== current}
						<button type="button" class="switch" onclick={() => onblitzcat(c)} title="Answer this category next">{CATEGORY_NAMES[c]}</button>
					{:else}
						{done ? '✓ ' : ''}{CATEGORY_NAMES[c]}
					{/if}
				</li>
			{/each}
		</ul>
	{:else}
	<p class="small">
		{level > 0 ? `${DEFENCE_NAMES[level]} on ${country(a.country)} · ` : ''}{nameOf(a.defender)} has <b>{a.skips}</b>
		{a.skips === 1 ? 'skip' : 'skips'} left{a.reinforced ? ' (Reinforcements sent)' : ''}.
		{#if actor}<b>{nameOf(actor)}’s go.</b>{/if}
	</p>
	{/if}
	{#if a.names.length > 0}
		<ol class="names">
			{#each a.names as n, i (i)}
				<li class:attacker={n.player === a.attacker}>
					<span class="by">{nameOf(n.player)}{n.by ? ` (🤝 ${nameOf(n.by)})` : ''}</span>
					{#if n.skipped}<i>skipped</i>{:else}{n.person}{/if}
				</li>
			{/each}
		</ol>
	{/if}
	<div class="buttons">
		{#if canGiveUp && actor}
			<button type="button" class="btn btn-ghost-dark" onclick={() => ongiveup(actor)}>
				{blitz ? 'Give up the Blitz' : 'Give up this go'}{me === null ? ` (${nameOf(actor)})` : ''}
			</button>
		{/if}
		{#each tagPlayers as id (id)}
			<button type="button" class="btn btn-ghost-dark" title="Once per duel: give this answer for your ally" onclick={() => ontagin(id)}>
				🤝 Tag in for {nameOf(game.step.name === 'name' ? (game.step.actor ?? '') : '')}{me === null ? ` (${nameOf(id)})` : ''}
			</button>
		{/each}
		{#if isDefender && !a.reinforced}
			<button
				type="button"
				class="btn btn-ghost-dark"
				disabled={reinforceWhy !== null}
				title={reinforceWhy ?? (blitz ? `${CONFIG.blitzSecondsPerDefence} s off the attacker’s clock` : '1 extra skip for this duel')}
				onclick={() => onreinforce(a.defender)}
			>
				🪖 Reinforcements ⭐ {CONFIG.reinforcementsFame}{me === null ? ` (${nameOf(a.defender)})` : ''}
			</button>
		{/if}
	</div>
	{#if !blitz && canGiveUp && actor === a.defender && a.skips > 0}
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
	.blitz {
		margin: 0;
		padding: 0;
		list-style: none;
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		font-size: var(--text-sm);
	}
	.blitz li {
		border: 2px solid var(--cat);
		border-radius: 999px;
		padding: 1px 10px;
		background: #fff;
	}
	.blitz li.done {
		background: var(--cat);
		color: #fff;
		font-weight: var(--weight-semibold);
	}
	.blitz li.now {
		outline: 3px solid var(--color-gold);
		font-weight: var(--weight-bold);
	}
	.switch {
		border: 0;
		background: none;
		padding: 0;
		font: inherit;
		color: inherit;
		text-decoration: underline;
		cursor: pointer;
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
