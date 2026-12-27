<script lang="ts">
	// Your wildcards (section 6), using the art in public/assets/cards/wildcards/.
	// Tap a card to see it big with its name and what it does; "Play" appears only
	// when the rules allow playing it right now (the server checks again).
	import { WILDCARD_NAMES, WILDCARD_TEXT, type WildcardId } from '../../../shared/config';

	interface Props {
		/** Whose hand this is, for the heading ("Your wildcards" or "Anna's wildcards"). */
		owner: string;
		cards: WildcardId[];
		/** Null if the card can be played now, otherwise why not. */
		whyNot: (card: WildcardId) => string | null;
		onplay: (card: WildcardId) => void;
	}
	let { owner, cards, whyNot, onplay }: Props = $props();

	let dialog = $state<HTMLDialogElement>();
	let open = $state<WildcardId | null>(null);
	const art = (card: WildcardId) => `/assets/cards/wildcards/wild-${card}.svg`;

	function show(card: WildcardId) {
		open = card;
		dialog?.showModal();
	}
	function play() {
		if (!open) return;
		onplay(open);
		dialog?.close();
	}
	const reason = $derived(open ? whyNot(open) : null);
</script>

<section class="hand" aria-label={owner}>
	<h3>{owner} <span class="count">({cards.length})</span></h3>
	<ul>
		{#each cards as card, i (`${card}-${i}`)}
			<li>
				<button type="button" class="card" class:playable={whyNot(card) === null} onclick={() => show(card)} aria-label="{WILDCARD_NAMES[card]}{whyNot(card) === null ? ' (can be played now)' : ''}">
					<img src={art(card)} alt="" width="630" height="880" />
				</button>
			</li>
		{/each}
	</ul>
</section>

<dialog bind:this={dialog} class="panel" aria-labelledby="wildcard-heading" onclose={() => (open = null)}>
	{#if open}
		<div class="big">
			<img src={art(open)} alt="" width="630" height="880" />
			<div class="about">
				<h2 id="wildcard-heading">{WILDCARD_NAMES[open]}</h2>
				<p class="kind">{WILDCARD_TEXT[open].kind}</p>
				<p>{WILDCARD_TEXT[open].text}</p>
				{#if reason}
					<p class="muted why">{reason}</p>
				{/if}
				<div class="buttons">
					{#if !reason}
						<button type="button" class="btn btn-primary" onclick={play}>Play {WILDCARD_NAMES[open]}</button>
					{/if}
					<button type="button" class="btn btn-ghost" onclick={() => dialog?.close()}>Close</button>
				</div>
			</div>
		</div>
	{/if}
</dialog>

<style>
	.hand {
		width: 100%;
	}
	h3 {
		margin: 0 0 6px;
		font-size: var(--text-base);
	}
	.count {
		font-weight: var(--weight-regular);
		opacity: 0.8;
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.card {
		padding: 0;
		border: 0;
		background: none;
		cursor: pointer;
		border-radius: 8px;
		transition: transform 0.12s;
	}
	.card img {
		display: block;
		width: 64px;
		height: auto;
		border-radius: 8px;
		box-shadow: 0 2px 6px rgb(0 0 0 / 0.35);
	}
	/* Playable now: lifted, with a gold outline. */
	.card.playable img {
		outline: 3px solid var(--color-gold);
		outline-offset: 1px;
	}
	.card.playable {
		transform: translateY(-3px);
	}
	.card:focus-visible {
		outline: 3px solid #fff;
		outline-offset: 3px;
	}
	dialog {
		width: min(100% - 32px, 34rem);
		border: 0;
		padding: var(--space-6);
	}
	dialog::backdrop {
		background: rgb(0 0 0 / 0.55);
	}
	.big {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-4);
		align-items: flex-start;
	}
	.big img {
		width: 170px;
		height: auto;
		border-radius: 12px;
		box-shadow: var(--shadow-card);
		flex: none;
	}
	.about {
		flex: 1 1 12rem;
		display: grid;
		gap: var(--space-2);
	}
	.about h2 {
		margin: 0;
		font-size: var(--text-2xl);
	}
	.about p {
		margin: 0;
	}
	.kind {
		font-weight: var(--weight-semibold);
		color: var(--cat-wildcard);
		text-transform: uppercase;
		font-size: var(--text-sm);
		letter-spacing: 0.05em;
	}
	.why {
		font-style: italic;
	}
	dialog .btn-ghost {
		color: var(--color-ink);
	}
</style>
