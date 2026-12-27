<script lang="ts">
	// The game table, laid out like public/assets/mockups/table-naming-turn.png:
	// seats around the board, the deck at the bottom. Used by the hot-seat game
	// (HotSeat.svelte, rules run in the browser) and online rooms (RoomGame.svelte,
	// rules run on the server). It only shows the state and reports what the
	// player clicks; the page around it decides what happens.
	import type { Snippet } from 'svelte';
	import Board from '../Board.svelte';
	import Seat from './Seat.svelte';
	import WildcardHand from './WildcardHand.svelte';
	import { CATEGORIES, CATEGORY_HINTS, CATEGORY_NAMES, CONFIG, WILDCARD_NAMES, type Category, type WildcardId } from '../../../shared/config';
	import {
		actingPlayerId,
		answerSecondsLeft,
		canPlayWildcard,
		claimableCountries,
		clockLeft,
		countriesOf,
		currentPlayerId,
		getPlayer,
		largestChain,
		type GameEventView,
		type GameView,
		type MapData,
	} from '../../../shared/engine';

	interface Props {
		/** The game as this screen may see it (other players' wildcards hidden, rulebook 2.6). */
		game: GameView;
		map: MapData;
		/** Country code → name. */
		countryNames: Record<string, string>;
		/** The current time in ms (online: the server's clock). */
		now: number;
		/** The engine player id of whoever is looking, or null on the hot-seat screen (everyone). */
		me?: string | null;
		/** Online rooms: engine player id → connected. Leave out for hot-seat. */
		online?: Record<string, boolean>;
		/** The last error to show (e.g. a name that's already been used). */
		message?: string | null;
		/** A line to show first in the turn feed (e.g. how the last vote went). */
		notice?: string | null;
		ondraw: () => void;
		onpick: (code: string) => void;
		onname: (person: string) => void;
		/** Play a wildcard (section 6) for a player. */
		onplay: (playerId: string, wildcard: WildcardId) => void;
		/** KnowItAll: the category chosen. */
		oncategory: (category: Category) => void;
		/** During the Back-Up pause: the players this screen can play Back-Up for (online: you, if you hold it). */
		backUpPlayers?: string[];
		/** What to show while an answer is checked: Accept / Reject, or the vote. */
		/** Replaces the name box while naming (online: search Wikipedia and pick the person). */
		name?: Snippet;
		check: Snippet;
		/** Buttons in the top bar (Quit, Leave…). */
		actions?: Snippet;
		/** Buttons in the game-over dialog. */
		over: Snippet;
	}
	let {
		game,
		map,
		countryNames,
		now,
		me = null,
		online,
		message = null,
		notice = null,
		ondraw,
		onpick,
		onname,
		onplay,
		oncategory,
		backUpPlayers = [],
		name,
		check,
		actions,
		over,
	}: Props = $props();

	// ---------- Derived view of the state ----------
	const current = $derived(getPlayer(game, currentPlayerId(game)));
	const step = $derived(game.step);
	/** Who is answering: the turn player, or someone trying Back-Up (6.4). */
	const actor = $derived(getPlayer(game, actingPlayerId(game)));
	const backUpTry = $derived((step.name === 'name' || step.name === 'check') && !!step.actor);
	/** Can this screen act now? (Naming and the check belong to whoever is answering.) */
	const canAct = $derived(me === null || me === (step.name === 'name' || step.name === 'check' ? actor.id : current.id));

	// Your wildcards: the hand this screen may see (online: yours; hot-seat: whoever is playing).
	const handOwner = $derived(game.players.find((p) => p.hand !== null && p.hand.length > 0) ?? null);
	const whyNot = (playerId: string) => (card: WildcardId) => canPlayWildcard(game, playerId, card, map, now);
	const effects = $derived(game.turnEffects);
	const backUpLeft = $derived(step.name === 'backup' ? Math.max(0, Math.ceil((step.deadline - now) / 1000)) : 0);
	const choosable = $derived(CATEGORIES.filter((c) => c !== 'friends-family' || game.settings.friendsFamily));
	const country = (code: string) => countryNames[code] ?? code;
	const nameOf = (id: string) => getPlayer(game, id).name;

	const owners = $derived(Object.fromEntries(Object.entries(game.owners).map(([code, id]) => [code, getPlayer(game, id).colour])));
	const ownerNames = $derived(Object.fromEntries(Object.entries(game.owners).map(([code, id]) => [code, nameOf(id)])));
	const claimable = $derived(step.name === 'pick' ? claimableCountries(game, current.id, map) : []);
	// Only the player picking sees the glowing choices; everyone sees the country being named.
	const selectable = $derived(
		step.name === 'pick'
			? canAct
				? claimable
				: []
			: step.name === 'name' || step.name === 'check' || step.name === 'backup'
				? [step.country]
				: [],
	);
	const firstCountry = $derived(countriesOf(game, current.id).length === 0);

	const stats = $derived(
		Object.fromEntries(
			game.players.map((p) => {
				const owned = countriesOf(game, p.id);
				return [p.id, { countries: owned.length, chain: largestChain(owned, map) }];
			}),
		),
	);

	// Seats around the board, like the mockup: 1 and 2 on the left, 3 on top, 4 and 5 on the right.
	const layout = $derived.by(() => {
		const ps = game.players;
		if (ps.length === 2) return { left: [ps[0]], top: [], right: [ps[1]] };
		if (ps.length === 3) return { left: [ps[0]], top: [ps[1]], right: [ps[2]] };
		if (ps.length === 4) return { left: [ps[0], ps[1]], top: [], right: [ps[2], ps[3]] };
		return { left: [ps[0], ps[1]], top: [ps[2]], right: [ps[3], ps[4]] };
	});

	// The last card drawn this turn, shown face up next to the deck.
	const lastDraw = $derived(game.log.findLast((e) => e.type === 'drew') as Extract<GameEventView, { type: 'drew' }> | undefined);
	const shownCard = $derived.by(() => {
		if (step.name === 'pick' || step.name === 'name' || step.name === 'check') return { kind: 'category' as const, category: step.category };
		return null;
	});
	const cardSrc = (category: Category) => `/assets/cards/card-${category}.svg`;

	// What happened on the previous turn(s), newest first, in plain words.
	function describe(e: GameEventView): string | null {
		switch (e.type) {
			case 'claimed':
				return `${nameOf(e.player)} claimed ${country(e.country)} with ${e.person} (${CATEGORY_NAMES[e.category]}).`;
			case 'failed':
				return e.reason === 'time'
					? `${nameOf(e.player)} ran out of time on ${country(e.country)}. It’s still free.`
					: `${e.person} was rejected for ${country(e.country)}. ${country(e.country)} is still free.`;
			case 'drew':
				return e.card.kind === 'wildcard'
					? e.card.wildcard
						? `${nameOf(e.player)} drew a wildcard: ${WILDCARD_NAMES[e.card.wildcard]}. It goes to their hand.`
						: `${nameOf(e.player)} drew a wildcard. It goes to their hand (secret).`
					: null;
			case 'boxed-in':
				return `${nameOf(e.player)} is boxed in: no free country next to their empire.`;
			case 'passed':
				return `${nameOf(e.player)} was away, so their turn passed.`;
			case 'played':
				return `${nameOf(e.player)} played ${WILDCARD_NAMES[e.wildcard]}.`;
			case 'chose':
				return `${nameOf(e.player)} chose ${CATEGORY_NAMES[e.category]} (KnowItAll).`;
			case 'time-up':
				return 'Time’s up! This is the last turn.';
			default:
				return null;
		}
	}
	const feed = $derived(
		[
			...game.log
				.map(describe)
				.filter((t): t is string => t !== null)
				.slice(-4)
				.reverse(),
		].slice(0, notice ? 3 : 4),
	);

	// ---------- Actions ----------
	let person = $state('');

	const doDraw = () => canAct && step.name === 'draw' && ondraw();
	function doPick(code: string) {
		if (canAct && step.name === 'pick') onpick(code);
	}
	function doName(event: SubmitEvent) {
		event.preventDefault();
		if (canAct) onname(person);
	}

	// The typed name is cleared once the answer has gone in (or the turn is over).
	$effect(() => {
		if (step.name !== 'name') person = '';
	});

	// Put the cursor in the name box as soon as naming starts.
	let nameInput = $state<HTMLInputElement>();
	$effect(() => {
		if (step.name === 'name' && canAct) nameInput?.focus();
	});

	function formatClock(ms: number): string {
		const total = Math.ceil(ms / 1000);
		const h = Math.floor(total / 3600);
		const m = Math.floor((total % 3600) / 60);
		const s = total % 60;
		const mm = String(m).padStart(h > 0 ? 2 : 1, '0');
		return `${h > 0 ? `${h}:` : ''}${mm}:${String(s).padStart(2, '0')}`;
	}

	const secondsLeft = $derived(answerSecondsLeft(game, now));
	const answerFraction = $derived(
		step.name === 'name'
			? Math.max(0, Math.min(1, (step.paused ? step.paused.remainingMs : step.deadline - now) / (game.settings.answerSeconds * 1000)))
			: 0,
	);

	const seatProps = (id: string) => ({
		...stats[id],
		active: id === current.id && step.name !== 'over',
		order: game.turnOrder.indexOf(id) + 1,
		online: online ? (online[id] ?? false) : undefined,
		isMe: me === id,
	});
</script>

<!-- The answer timer. Paused while the server searches: "Searching…", and no time is lost. -->
{#snippet answerTimer()}
	{@const paused = step.name === 'name' && !!step.paused}
	<div class="timer" class:paused role="timer" aria-label={paused ? 'Timer paused while searching' : `${secondsLeft} seconds left`}>
		<div class="timer-fill" style:width="{answerFraction * 100}%" class:low={!paused && (secondsLeft ?? 0) <= 5}></div>
		<span>{paused ? `Searching… (${secondsLeft} s left, paused)` : `${secondsLeft} s`}</span>
	</div>
{/snippet}

<div class="table">
	<header class="bar">
		<div class="turn-banner" style:--colour={current.colour}>
			{#if step.name === 'over'}
				Game over
			{:else}
				<span class="dot" aria-hidden="true"></span>
				<span><b>{current.name}</b>’s turn</span>
			{/if}
		</div>
		<div class="clock" class:urgent={clockLeft(game, now) < 60_000} role="timer" aria-label="Game clock">
			{#if game.timeUp && step.name !== 'over'}
				<span class="last">Last turn</span>
			{:else}
				⏱ {formatClock(clockLeft(game, now))}
			{/if}
		</div>
		{@render actions?.()}
	</header>

	<div class="grid">
		<div class="side left">
			{#each layout.left as p (p.id)}
				<Seat player={p} {...seatProps(p.id)} />
			{/each}
		</div>
		<div class="top">
			{#each layout.top as p (p.id)}
				<Seat player={p} {...seatProps(p.id)} />
			{/each}
		</div>
		<div class="side right">
			{#each layout.right as p (p.id)}
				<Seat player={p} {...seatProps(p.id)} />
			{/each}
		</div>

		<div class="board">
			<Board {owners} {ownerNames} {selectable} onpick={doPick} />
		</div>

		<!-- The deck and the turn, at the bottom like the mockup. -->
		<section class="deck-area" aria-label="The deck and this turn">
			<div class="cards">
				<button
					type="button"
					class="deck"
					onclick={doDraw}
					disabled={step.name !== 'draw' || !canAct}
					aria-label="Draw a card"
					title={step.name === 'draw' && canAct ? 'Draw a card' : ''}
				>
					<img src="/assets/cards/card-back.svg" alt="" width="630" height="880" />
				</button>
				{#if shownCard}
					<img class="face" src={cardSrc(shownCard.category)} alt={CATEGORY_NAMES[shownCard.category]} width="630" height="880" />
				{:else if lastDraw?.card.kind === 'wildcard' && step.name === 'draw'}
					<img
						class="face"
						src={lastDraw.card.wildcard ? `/assets/cards/wildcards/wild-${lastDraw.card.wildcard}.svg` : '/assets/cards/card-wildcard.svg'}
						alt={lastDraw.card.wildcard ? `Wildcard: ${WILDCARD_NAMES[lastDraw.card.wildcard]}` : 'A wildcard (secret)'}
						width="630"
						height="880"
					/>
				{/if}
			</div>

			<div class="turn panel" aria-live="polite">
				{#if step.name === 'draw'}
					{#if canAct}
						<h2>
							{#if effects.played === 'double-trouble' && effects.claimsLeft === 1}
								Double Trouble: draw your second card
							{:else}
								{me ? 'Your turn: draw a card' : `${current.name}, draw a card`}
							{/if}
						</h2>
						{#if effects.played === 'passport'}
							<p><b>Passport:</b> you can claim a free country anywhere on the map.</p>
						{:else if effects.played === 'double-trouble'}
							<p><b>Double Trouble:</b> claim {effects.claimsLeft === 2 ? 'two countries this turn' : 'your second country'}.</p>
						{:else if !effects.played && handOwner?.id === current.id}
							<p class="muted">You can play a wildcard first: tap a card in your hand below.</p>
						{:else}
							<p class="muted">Everyone sees the category.</p>
						{/if}
						{#if lastDraw?.player === current.id && lastDraw.card.kind === 'wildcard' && effects.played}
							<p class="muted">You drew a wildcard: it goes to your hand. Draw again.</p>
						{/if}
						<button type="button" class="btn btn-primary" onclick={doDraw}>Draw a card</button>
					{:else}
						<h2>Waiting for {current.name} to draw a card…</h2>
						{#if online && !online[current.id]}
							<p class="muted">{current.name} is offline. Their turn passes if they don’t come back in time.</p>
						{/if}
					{/if}
				{:else if step.name === 'choose'}
					<!-- KnowItAll: choose any category instead of drawing -->
					<h2>KnowItAll: choose a category</h2>
					{#if canAct}
						<div class="categories">
							{#each choosable as c (c)}
								<button type="button" class="category" style:--cat="var(--cat-{c})" onclick={() => oncategory(c)}>
									<img src={cardSrc(c)} alt="" width="630" height="880" />
									<span>{CATEGORY_NAMES[c]}</span>
								</button>
							{/each}
						</div>
					{:else}
						<p>{current.name} played KnowItAll and is choosing a category.</p>
					{/if}
				{:else if step.name === 'pick'}
					<h2>{CATEGORY_NAMES[step.category]}</h2>
					{#if canAct}
						<p>
							<b>{me ? 'You' : current.name}</b>, pick a free country
							{firstCountry || game.settings.freePlacement || effects.anywhere ? 'anywhere on the map' : `next to ${me ? 'your' : 'their'} empire`}{effects.anywhere ? ' (Passport)' : ''}. The ones you can
							pick are glowing ({claimable.length}).
						</p>
						{#if game.lastFailed && claimable.includes(game.lastFailed.country)}
							<p class="muted">{country(game.lastFailed.country)} is still free after the last try: you can go for it.</p>
						{/if}
					{:else}
						<p>{current.name} is picking a country.</p>
					{/if}
				{:else if step.name === 'name' && !canAct}
					<h2>{CATEGORY_NAMES[step.category]} from {country(step.country)}</h2>
					{#if backUpTry}<p class="backup-note">{actor.name} is using Back-Up</p>{/if}
					<p>{step.paused ? `${actor.name}’s search is running…` : `${actor.name} is thinking of a name…`}</p>
					{@render answerTimer()}
				{:else if step.name === 'name' && name}
					<h2>{CATEGORY_NAMES[step.category]} from {country(step.country)}</h2>
					{#if backUpTry}<p class="backup-note">{actor.name}: your Back-Up try</p>{/if}
					<p class="muted">{CATEGORY_HINTS[step.category]}.</p>
					{@render name()}
					{@render answerTimer()}
				{:else if step.name === 'name'}
					<h2>{CATEGORY_NAMES[step.category]} from {country(step.country)}</h2>
					{#if backUpTry}<p class="backup-note">{actor.name}: your Back-Up try</p>{/if}
					<p class="muted">{CATEGORY_HINTS[step.category]}.</p>
					<form class="name-form" onsubmit={doName}>
						<label class="visually-hidden" for="person">Name a person</label>
						<input
							bind:this={nameInput}
							id="person"
							class="input"
							bind:value={person}
							autocomplete="off"
							placeholder="Name a person"
							maxlength="100"
						/>
						<button type="submit" class="btn btn-primary">Answer</button>
					</form>
					{@render answerTimer()}
				{:else if step.name === 'check'}
					{#if backUpTry}<p class="backup-note">{actor.name}’s Back-Up try</p>{/if}
					{@render check()}
				{:else if step.name === 'backup'}
					<!-- 6.4: a short pause after every failed claim, the same for everyone -->
					<h2>{country(step.country)} is still free</h2>
					<p class="muted">A moment for anyone holding Back-Up to try it ({CATEGORY_NAMES[step.category]}).</p>
					{#each backUpPlayers as id (id)}
						<button type="button" class="btn btn-primary" onclick={() => onplay(id, 'back-up')}>
							Play Back-Up{me === null ? ` (${nameOf(id)})` : ''}
						</button>
					{/each}
					<div class="timer" role="timer" aria-label="{backUpLeft} seconds left">
						<div class="timer-fill" style:width="{Math.min(100, (backUpLeft / CONFIG.backUpSeconds) * 100)}%"></div>
						<span>{backUpLeft} s</span>
					</div>
				{/if}

				{#if handOwner && step.name !== 'over'}
					<WildcardHand
						owner={me === null ? `${handOwner.name}’s wildcards` : 'Your wildcards'}
						cards={handOwner.hand ?? []}
						whyNot={whyNot(handOwner.id)}
						onplay={(card) => onplay(handOwner.id, card)}
					/>
				{/if}

				{#if message}
					<p class="alert alert-error" role="alert">{message}</p>
				{/if}

				{#if (feed.length > 0 || notice) && step.name !== 'over'}
					<ul class="feed">
						{#if notice}<li>{notice}</li>{/if}
						{#each feed as line, i (i)}
							<li>{line}</li>
						{/each}
					</ul>
				{/if}
			</div>
		</section>
	</div>

	{#if step.name === 'over' && game.result}
		<div class="over-backdrop">
			<div class="over panel" role="dialog" aria-modal="true" aria-labelledby="over-heading">
				<h2 id="over-heading">
					{#if game.result.winners.length === 1}
						{nameOf(game.result.winners[0])} wins!
					{:else}
						{game.result.winners.map(nameOf).join(' and ')} share the win!
					{/if}
				</h2>
				<p class="muted">Biggest empire when the time ran out. Ties go to the longest chain.</p>
				<ol class="standings">
					{#each game.result.standings as s (s.player)}
						<li style:--colour={getPlayer(game, s.player).colour}>
							<span class="dot" aria-hidden="true"></span>
							<span class="who">{nameOf(s.player)}</span>
							<span>{s.score} {s.score === 1 ? 'point' : 'points'}</span>
							<span class="muted">chain {s.chain}</span>
						</li>
					{/each}
				</ol>
				{@render over()}
			</div>
		</div>
	{/if}
</div>

<style>
	.table {
		max-width: 1500px;
		margin: 0 auto;
		padding: 0 16px 32px;
	}

	.bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px 16px;
		margin-bottom: 12px;
	}
	.turn-banner {
		display: flex;
		align-items: center;
		gap: 10px;
		font-size: var(--text-xl);
		font-weight: var(--weight-semibold);
	}
	.dot {
		flex: none;
		width: 24px;
		height: 24px;
		border-radius: 50%;
		background: var(--colour);
		border: 2px solid #000;
	}
	.clock {
		margin-left: auto;
		background: #fff;
		color: var(--color-ink);
		border-radius: 999px;
		padding: 4px 16px;
		font-size: var(--text-xl);
		font-weight: var(--weight-bold);
		font-variant-numeric: tabular-nums;
	}
	.clock.urgent {
		color: var(--color-danger);
	}
	.last {
		color: var(--color-danger);
	}

	/* Phones: board first, then the deck and turn, then the seats. */
	.grid {
		display: grid;
		gap: 12px;
		grid-template-columns: 1fr;
		grid-template-areas:
			'board'
			'deck'
			'top'
			'left'
			'right';
	}
	.board {
		grid-area: board;
		min-width: 0;
	}
	.top {
		grid-area: top;
	}
	.left {
		grid-area: left;
	}
	.right {
		grid-area: right;
	}
	.deck-area {
		grid-area: deck;
	}
	.side,
	.top {
		display: grid;
		gap: 12px;
		align-content: start;
	}
	.top:empty {
		display: none;
	}

	/* Wide screens: the mockup's layout. Seats left and right, one on top, the deck below. */
	@media (min-width: 1100px) {
		.grid {
			grid-template-columns: minmax(200px, 250px) minmax(0, 1fr) minmax(200px, 250px);
			grid-template-areas:
				'.    top   .'
				'left board right'
				'.    deck  .';
		}
		.top {
			justify-self: center;
			width: min(100%, 360px);
		}
		.side {
			align-content: center;
		}
	}

	.deck-area {
		display: flex;
		flex-wrap: wrap;
		gap: 16px;
		align-items: flex-start;
		justify-content: center;
	}
	.cards {
		display: flex;
		align-items: flex-start;
		gap: 12px;
	}
	.deck,
	.face {
		width: 110px;
		height: auto;
	}
	.deck {
		padding: 0;
		border: 0;
		background: none;
		border-radius: 10px;
		cursor: pointer;
		/* A small stack under the top card. */
		box-shadow:
			4px 4px 0 #fff,
			4px 4px 0 2px rgb(0 0 0 / 0.3),
			8px 8px 0 #fff,
			8px 8px 0 2px rgb(0 0 0 / 0.3);
	}
	.deck img,
	.face {
		display: block;
		border-radius: 10px;
	}
	.deck img {
		width: 100%;
		height: auto;
	}
	.face {
		box-shadow: var(--shadow-card);
	}
	.deck:disabled {
		cursor: default;
	}
	.deck:not(:disabled):hover {
		transform: translateY(-3px);
	}
	.deck:focus-visible {
		outline: 3px solid #fff;
		outline-offset: 4px;
	}

	.turn {
		flex: 1 1 22rem;
		max-width: 36rem;
		padding: 16px 18px;
		display: grid;
		gap: 8px;
	}
	/* :global so it also styles the check step, which the page passes in. */
	.turn :global(h2) {
		margin: 0;
		font-size: var(--text-xl);
	}
	.turn :global(p) {
		margin: 0;
	}
	/* Paused answer timer: striped, so it's clearly not running. */
	.turn :global(.timer.paused .timer-fill) {
		background: repeating-linear-gradient(45deg, #b9b9b9 0 8px, #d6d6d6 8px 16px);
	}
	.backup-note {
		font-weight: var(--weight-bold);
		color: var(--cat-wildcard);
	}
	/* KnowItAll: the five category cards to choose from */
	.categories {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.category {
		display: grid;
		justify-items: center;
		gap: 4px;
		width: 84px;
		padding: 6px;
		border: 2px solid var(--cat);
		border-radius: 10px;
		background: #fff;
		color: var(--color-ink);
		cursor: pointer;
		font-size: 12px;
		font-weight: var(--weight-semibold);
		line-height: 1.2;
		text-align: center;
	}
	.category img {
		width: 56px;
		height: auto;
		border-radius: 6px;
	}
	.category:hover {
		background: var(--color-panel-soft);
	}
	.category:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	.name-form {
		display: flex;
		gap: 8px;
	}
	.name-form .input {
		flex: 1;
	}
	.feed {
		margin: 4px 0 0;
		padding: 8px 0 0;
		border-top: 1px solid #ddd;
		list-style: none;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
		display: grid;
		gap: 2px;
	}
	.feed li:first-child {
		color: var(--color-ink);
		font-weight: var(--weight-semibold);
	}

	.over-backdrop {
		position: fixed;
		inset: 0;
		background: rgb(0 0 0 / 0.55);
		display: grid;
		place-items: center;
		padding: 16px;
		z-index: 20;
	}
	.over {
		width: min(100%, 28rem);
		display: grid;
		gap: 12px;
	}
	.over h2 {
		margin: 0;
		font-size: var(--text-2xl);
	}
	.over p,
	.over :global(p) {
		margin: 0;
	}
	.standings {
		margin: 0;
		padding: 0;
		list-style: none;
		display: grid;
		gap: 6px;
	}
	.standings li {
		display: flex;
		align-items: center;
		gap: 10px;
		font-weight: var(--weight-semibold);
	}
	.standings .who {
		flex: 1;
	}

</style>
