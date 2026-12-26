<script lang="ts">
	// The hot-seat table, laid out like public/assets/mockups/table-naming-turn.png:
	// seats around the board, the deck at the bottom. All rules come from
	// shared/engine.ts; this component only shows the state and sends actions.
	import Board from '../Board.svelte';
	import Seat from './Seat.svelte';
	import { CATEGORY_HINTS, CATEGORY_NAMES, WILDCARD_NAMES, type Category } from '../../../shared/config';
	import {
		answerSecondsLeft,
		claimableCountries,
		clockLeft,
		countriesOf,
		currentPlayerId,
		draw,
		getPlayer,
		largestChain,
		pick,
		resolveCheck,
		submitName,
		tick,
		type Ctx,
		type GameEvent,
		type GameState,
		type MapData,
		type Outcome,
	} from '../../../shared/engine';

	interface Props {
		game: GameState;
		map: MapData;
		/** Country code → name. */
		countryNames: Record<string, string>;
		onchange: (next: GameState) => void;
		onquit: () => void;
	}
	let { game, map, countryNames, onchange, onquit }: Props = $props();

	// ---------- Time ----------
	let now = $state(Date.now());
	const ctx = (): Ctx => ({ map, rng: Math.random, now: Date.now() });

	$effect(() => {
		const timer = setInterval(() => {
			now = Date.now();
			// Moves the game clock and the answer timer on (time-outs, the end of the game).
			const next = tick(game, ctx());
			if (next !== game) onchange(next);
		}, 250);
		return () => clearInterval(timer);
	});

	// ---------- Derived view of the state ----------
	const current = $derived(getPlayer(game, currentPlayerId(game)));
	const step = $derived(game.step);
	const country = (code: string) => countryNames[code] ?? code;
	const nameOf = (id: string) => getPlayer(game, id).name;

	const owners = $derived(Object.fromEntries(Object.entries(game.owners).map(([code, id]) => [code, getPlayer(game, id).colour])));
	const ownerNames = $derived(Object.fromEntries(Object.entries(game.owners).map(([code, id]) => [code, nameOf(id)])));
	const claimable = $derived(step.name === 'pick' ? claimableCountries(game, current.id, map) : []);
	const selectable = $derived(step.name === 'pick' ? claimable : step.name === 'name' || step.name === 'check' ? [step.country] : []);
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
	const lastDraw = $derived(game.log.findLast((e) => e.type === 'drew') as Extract<GameEvent, { type: 'drew' }> | undefined);
	const shownCard = $derived.by(() => {
		if (step.name === 'pick' || step.name === 'name' || step.name === 'check') return { kind: 'category' as const, category: step.category };
		return null;
	});
	const cardSrc = (category: Category) => `/assets/cards/card-${category}.svg`;

	// What happened on the previous turn(s), newest first, in plain words.
	function describe(e: GameEvent): string | null {
		switch (e.type) {
			case 'claimed':
				return `${nameOf(e.player)} claimed ${country(e.country)} with ${e.person} (${CATEGORY_NAMES[e.category]}).`;
			case 'failed':
				return e.reason === 'time'
					? `${nameOf(e.player)} ran out of time on ${country(e.country)}. It’s still free.`
					: `${e.person} was rejected for ${country(e.country)}. ${country(e.country)} is still free.`;
			case 'drew':
				return e.card.kind === 'wildcard'
					? `${nameOf(e.player)} drew a wildcard: ${WILDCARD_NAMES[e.card.wildcard]}. It goes to their hand.`
					: null;
			case 'boxed-in':
				return `${nameOf(e.player)} is boxed in: no free country next to their empire.`;
			case 'time-up':
				return 'Time’s up! This is the last turn.';
			default:
				return null;
		}
	}
	const feed = $derived(
		game.log
			.map(describe)
			.filter((t): t is string => t !== null)
			.slice(-4)
			.reverse(),
	);

	// ---------- Actions ----------
	let message = $state<string | null>(null);
	let person = $state('');

	function run(outcome: Outcome) {
		message = outcome.error ? outcome.error.message : null;
		if (outcome.state !== game) onchange(outcome.state);
		return !outcome.error;
	}
	const doDraw = () => run(draw(game, current.id, ctx()));
	function doPick(code: string) {
		if (step.name === 'pick') run(pick(game, current.id, code, ctx()));
	}
	function doName(event: SubmitEvent) {
		event.preventDefault();
		if (run(submitName(game, current.id, person, ctx()))) person = '';
	}
	const doCheck = (accepted: boolean) => run(resolveCheck(game, current.id, accepted, ctx()));

	// A new turn clears the last warning and the typed name.
	let lastTurn = $state(0);
	$effect(() => {
		if (game.turn !== lastTurn) {
			lastTurn = game.turn;
			message = null;
			person = '';
		}
	});

	// Put the cursor in the name box as soon as naming starts.
	let nameInput = $state<HTMLInputElement>();
	$effect(() => {
		if (step.name === 'name') nameInput?.focus();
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
		step.name === 'name' ? Math.max(0, Math.min(1, (step.deadline - now) / (game.settings.answerSeconds * 1000))) : 0,
	);

	function confirmQuit() {
		if (game.step.name === 'over' || confirm('Quit this game? It can’t be resumed.')) onquit();
	}
</script>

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
		<button type="button" class="btn btn-ghost quit" onclick={confirmQuit}>Quit game</button>
	</header>

	<div class="grid">
		<div class="side left">
			{#each layout.left as p (p.id)}
				<Seat player={p} {...stats[p.id]} active={p.id === current.id && step.name !== 'over'} order={game.turnOrder.indexOf(p.id) + 1} />
			{/each}
		</div>
		<div class="top">
			{#each layout.top as p (p.id)}
				<Seat player={p} {...stats[p.id]} active={p.id === current.id && step.name !== 'over'} order={game.turnOrder.indexOf(p.id) + 1} />
			{/each}
		</div>
		<div class="side right">
			{#each layout.right as p (p.id)}
				<Seat player={p} {...stats[p.id]} active={p.id === current.id && step.name !== 'over'} order={game.turnOrder.indexOf(p.id) + 1} />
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
					disabled={step.name !== 'draw'}
					aria-label="Draw a card"
					title={step.name === 'draw' ? 'Draw a card' : ''}
				>
					<img src="/assets/cards/card-back.svg" alt="" width="630" height="880" />
				</button>
				{#if shownCard}
					<img class="face" src={cardSrc(shownCard.category)} alt={CATEGORY_NAMES[shownCard.category]} width="630" height="880" />
				{:else if lastDraw?.card.kind === 'wildcard' && step.name === 'draw'}
					<img
						class="face"
						src="/assets/cards/wildcards/wild-{lastDraw.card.wildcard}.svg"
						alt="Wildcard: {WILDCARD_NAMES[lastDraw.card.wildcard]}"
						width="630"
						height="880"
					/>
				{/if}
			</div>

			<div class="turn panel" aria-live="polite">
				{#if step.name === 'draw'}
					<h2>{current.name}, draw a card</h2>
					<p class="muted">Everyone sees the category.</p>
					<button type="button" class="btn btn-primary" onclick={doDraw}>Draw a card</button>
				{:else if step.name === 'pick'}
					<h2>{CATEGORY_NAMES[step.category]}</h2>
					<p>
						<b>{current.name}</b>, pick a free country
						{firstCountry || game.settings.freePlacement ? 'anywhere on the map' : 'next to your empire'}. The ones you can
						pick are glowing ({claimable.length}).
					</p>
					{#if game.lastFailed && claimable.includes(game.lastFailed.country)}
						<p class="muted">{country(game.lastFailed.country)} is still free after the last try: you can go for it.</p>
					{/if}
				{:else if step.name === 'name'}
					<h2>{CATEGORY_NAMES[step.category]} from {country(step.country)}</h2>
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
					<div class="timer" role="timer" aria-label="{secondsLeft} seconds left">
						<div class="timer-fill" style:width="{answerFraction * 100}%" class:low={(secondsLeft ?? 0) <= 5}></div>
						<span>{secondsLeft} s</span>
					</div>
				{:else if step.name === 'check'}
					{#if step.category === 'friends-family'}
						<h2>Does everyone know {step.person}?</h2>
						<p class="muted">
							Friends &amp; Family: the answer only counts if every other player knows this person. (The real vote comes later.)
						</p>
					{:else}
						<h2>{step.person}</h2>
						<p class="muted">
							Is {step.person} {CATEGORY_HINTS[step.category].toLowerCase()} from {country(step.country)}? (Stands in for the
							Wikipedia check, which comes later.)
						</p>
					{/if}
					<div class="buttons">
						<button type="button" class="btn btn-accept" onclick={() => doCheck(true)}>✓ Accept</button>
						<button type="button" class="btn btn-reject" onclick={() => doCheck(false)}>✗ Reject</button>
					</div>
				{/if}

				{#if message}
					<p class="alert alert-error" role="alert">{message}</p>
				{/if}

				{#if feed.length > 0 && step.name !== 'over'}
					<ul class="feed">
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
				<button type="button" class="btn btn-primary btn-block" onclick={onquit}>New game</button>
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
	.turn h2 {
		margin: 0;
		font-size: var(--text-xl);
	}
	.turn p {
		margin: 0;
	}
	.name-form {
		display: flex;
		gap: 8px;
	}
	.name-form .input {
		flex: 1;
	}
	.timer {
		position: relative;
		height: 26px;
		border-radius: 999px;
		background: #eee;
		overflow: hidden;
		border: 2px solid var(--color-ink);
	}
	.timer-fill {
		position: absolute;
		inset: 0 auto 0 0;
		background: var(--cat-athletes);
		transition: width 0.25s linear;
	}
	.timer-fill.low {
		background: var(--cat-friends-family);
	}
	.timer span {
		position: relative;
		display: block;
		text-align: center;
		font-weight: var(--weight-bold);
		line-height: 22px;
		font-variant-numeric: tabular-nums;
	}
	.buttons {
		display: flex;
		gap: 10px;
		flex-wrap: wrap;
	}
	.btn-accept {
		background: #2f6b12;
		color: #fff;
	}
	.btn-reject {
		background: var(--color-danger);
		color: #fff;
	}
	.btn-accept,
	.btn-reject {
		flex: 1;
		font-size: var(--text-lg);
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
	.over p {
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

	@media (prefers-reduced-motion: reduce) {
		.timer-fill {
			transition: none;
		}
	}
</style>
