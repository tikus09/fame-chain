<script lang="ts">
	// A row of cards from public/assets/cards/. On narrow screens the row wraps.
	interface Card {
		/** File name inside public/assets/cards/, e.g. "card-athletes.svg". */
		file: string;
		/** What the card shows, for screen readers. */
		label: string;
	}

	let { cards }: { cards: Card[] } = $props();
</script>

<ul class="cards" aria-label="The cards">
	{#each cards as card (card.file)}
		<li class="card">
			<img src={`/assets/cards/${card.file}`} alt={card.label} width="630" height="880" />
		</li>
	{/each}
</ul>

<style>
	.cards {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: var(--space-4);
		max-width: 75rem;
	}

	.card {
		width: clamp(6.5rem, 13vw, 10.5rem);
	}

	.card img {
		width: 100%;
		height: auto;
		border-radius: var(--radius-card);
		box-shadow: var(--shadow-card);
		transition: transform 150ms ease;
	}

	.card:hover img {
		transform: translateY(-0.4rem) rotate(-2deg);
	}

	@media (prefers-reduced-motion: reduce) {
		.card img {
			transition: none;
		}
	}
</style>
