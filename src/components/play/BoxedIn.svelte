<script lang="ts">
	// Boxed in (rulebook 4.8, Slow-paced and Infinite): none of the countries next to
	// yours is free. This panel shows the players blocking you, with a Passage button
	// (cross their countries) and a Buy-out button (one of their countries that
	// touches yours). They accept or refuse; the server checks every offer.
	import { CONFIG } from '../../../shared/config';
	import { blockingNeighbours, offerProblem, type GameView, type MapData, type Offer } from '../../../shared/engine';

	interface Props {
		game: GameView;
		/** The boxed-in player (whose turn it is). */
		playerId: string;
		map: MapData;
		country: (code: string) => string;
		nameOf: (playerId: string) => string;
		onoffer: (offer: Offer) => void;
	}
	let { game, playerId, map, country, nameOf, onoffer }: Props = $props();

	const neighbours = $derived(blockingNeighbours(game, playerId, map));
	const fame = $derived(game.players.find((p) => p.id === playerId)?.fame ?? 0);
	const problem = $derived(offerProblem(game, playerId, map));
	const offersLeft = $derived(CONFIG.maxOffersPerTurn - (game.turnEffects.offers ?? 0));
	const passages = $derived((game.passages ?? []).filter((p) => p.player === playerId));

	/** What's typed for each neighbour: the amount and the Buy-out country. */
	let amounts = $state<Record<string, number>>({});
	let buyouts = $state<Record<string, string>>({});
	const amountFor = (id: string) => amounts[id] ?? Math.min(fame, 3);
	const countryFor = (id: string, countries: string[]) => buyouts[id] ?? countries[0];
	const valid = (id: string) => Number.isInteger(amountFor(id)) && amountFor(id) >= 1 && amountFor(id) <= fame;
</script>

<section class="boxed" aria-labelledby="boxed-heading">
	<h3 id="boxed-heading">🧱 Boxed in</h3>
	<p class="muted">
		No free country is next to your empire. Offer a neighbour Fame: a <b>Passage</b> lets you claim on the other side of their countries
		({CONFIG.passageTurns} turns, buy again for more); a <b>Buy-out</b> buys one of their countries that touches yours. They can refuse.
	</p>
	{#each passages as p (p.through)}
		<p class="have">
			🚪 Your Passage through {nameOf(p.through)}: {p.turnsLeft} {p.turnsLeft === 1 ? 'turn' : 'turns'} left, this one included. Draw a card to claim
			beyond their countries, or buy more turns.
		</p>
	{/each}
	{#if problem && neighbours.length > 0}
		<p class="why">{problem}</p>
	{:else}
		<p class="small">You have ⭐ {fame} Fame · {offersLeft} {offersLeft === 1 ? 'offer' : 'offers'} left this turn.</p>
	{/if}
	<ul>
		{#each neighbours as n (n.player)}
			<li>
				<b class="who">{nameOf(n.player)}</b>
				<label class="amount">
					<span>Fame</span>
					<input
						class="input"
						type="number"
						min="1"
						max={fame}
						step="1"
						value={amountFor(n.player)}
						oninput={(e) => (amounts[n.player] = Math.floor(Number(e.currentTarget.value)))}
						disabled={!!problem}
					/>
				</label>
				<div class="buttons">
					<button
						type="button"
						class="btn btn-primary"
						disabled={!!problem || !valid(n.player)}
						onclick={() => onoffer({ kind: 'passage', to: n.player, fame: amountFor(n.player) })}
					>
						Offer Passage
					</button>
					<span class="buyout">
						<label class="visually-hidden" for="buyout-{n.player}">Country to buy from {nameOf(n.player)}</label>
						<select
							id="buyout-{n.player}"
							class="input"
							value={countryFor(n.player, n.countries)}
							onchange={(e) => (buyouts[n.player] = e.currentTarget.value)}
							disabled={!!problem}
						>
							{#each n.countries as code (code)}
								<option value={code}>{country(code)}</option>
							{/each}
						</select>
						<button
							type="button"
							class="btn btn-ghost-dark"
							disabled={!!problem || !valid(n.player)}
							onclick={() => onoffer({ kind: 'buyout', to: n.player, fame: amountFor(n.player), country: countryFor(n.player, n.countries) })}
						>
							Offer Buy-out
						</button>
					</span>
				</div>
			</li>
		{/each}
	</ul>
	<p class="muted small">If everyone refuses, draw as usual and wait for a wildcard that helps.</p>
</section>

<style>
	.boxed {
		border: 2px dashed var(--cat-wildcard);
		border-radius: 12px;
		padding: 10px 12px;
		display: grid;
		gap: 6px;
	}
	h3 {
		margin: 0;
		font-size: var(--text-lg);
	}
	p {
		margin: 0;
	}
	.small {
		font-size: var(--text-sm);
	}
	.why {
		font-size: var(--text-sm);
		font-style: italic;
	}
	.have {
		font-weight: var(--weight-semibold);
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 8px;
	}
	li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 10px;
		padding-top: 6px;
		border-top: 1px solid #eee;
	}
	.who {
		min-width: 4rem;
	}
	.amount {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		font-size: var(--text-sm);
	}
	.amount input {
		width: 4.5rem;
	}
	.buttons,
	.buyout {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		align-items: center;
	}
	select {
		max-width: 10rem;
	}
	.btn-ghost-dark {
		background: none;
		border: 2px solid var(--color-line-strong);
		color: var(--color-ink);
	}
</style>
