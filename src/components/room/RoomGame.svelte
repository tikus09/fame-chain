<script lang="ts">
	// An online game: the same table as the hot-seat game, but the server runs
	// the rules. Clicks become intents sent to the room.
	// Naming (Phase 5): the player searches Wikipedia and picks the right person;
	// the server checks them with Wikidata and shows everyone the result. If it
	// can't decide, or for Friends & Family, the other players vote ✅ / ❌.
	import Table from '../play/Table.svelte';
	import SuggestPerson from './SuggestPerson.svelte';
	import { CATEGORY_HINTS, CONFIG } from '../../../shared/config';
	import { actingPlayerId, canPlayWildcard, getPlayer, type AnswerCategory, type MapData } from '../../../shared/engine';
	import { playerOfUser, userOfPlayer, type RoomView } from '../../../shared/room';
	import type { Candidate } from '../../../shared/wikidata';

	/** What the client can send. */
	export type ClientIntent =
		| import('../../../shared/room').Intent
		| { t: 'search'; query: string }
		| { t: 'choose'; id: string };

	interface Props {
		room: RoomView;
		you: string;
		map: MapData;
		countryNames: Record<string, string>;
		/** The server's time now. */
		now: number;
		message: string | null;
		/** Search results for this player (nobody else sees them). */
		candidates: { query: string; people: Candidate[] } | null;
		send: (intent: ClientIntent) => void;
	}
	let { room, you, map, countryNames, now, message, candidates, send }: Props = $props();

	const game = $derived(room.game!);
	const me = $derived(playerOfUser(room, you) ?? 'watching');
	const isHost = $derived(room.hostId === you);
	const country = (code: string) => countryNames[code] ?? code;
	const hint = (c: AnswerCategory) => (c === 'any' ? 'someone famous' : CATEGORY_HINTS[c].toLowerCase());
	const nameOfUser = (userId: string) => {
		const i = room.seats.findIndex((s) => s.userId === userId);
		return i >= 0 ? getPlayer(game, `p${i + 1}`).name : 'Someone';
	};

	const online = $derived(Object.fromEntries(room.seats.map((s, i) => [`p${i + 1}`, room.online.includes(s.userId)])));

	// ---------- Searching for a name ----------
	let query = $state('');
	let searching = $state(false);
	let searchedFor = $state('');
	$effect(() => {
		// New results (or an error) end the wait; a new turn starts afresh.
		if (candidates || message) searching = false;
	});
	/** Naming now: your answer, or everyone's in an Open Season race. */
	const naming = $derived(game.step.name === 'name' || game.step.name === 'race');
	$effect(() => {
		if (!naming) {
			query = '';
			searchedFor = '';
			searching = false;
		}
	});
	function pickPerson(id: string) {
		send({ t: 'choose', id });
		// Open Season: after a miss you search afresh, so the old list goes away.
		if (game.step.name === 'race') {
			searchedFor = '';
			query = '';
		}
	}
	function search(event: SubmitEvent) {
		event.preventDefault();
		if (query.trim().length < 2) return;
		searching = true;
		searchedFor = query.trim();
		send({ t: 'search', query: query.trim() });
	}
	// Open Season: whose answers are being checked right now (yours too).
	const myRaceCheck = $derived(room.racing?.[you] ?? null);
	const othersChecking = $derived(Object.entries(room.racing ?? {}).filter(([id]) => id !== you));
	const raceMiss = $derived(
		game.step.name === 'race' && room.lastResult && !room.lastResult.accepted && room.lastResult.country === game.step.country ? room.lastResult : null,
	);
	const shownCandidates = $derived(candidates && candidates.query === searchedFor && naming && !myRaceCheck ? candidates.people : null);

	// ---------- The vote ----------
	const vote = $derived(room.vote);
	const answerer = $derived(userOfPlayer(room, actingPlayerId(game)));
	// The Back-Up or Shield pause: a Play button for you if you hold the card and may play it (nobody else sees it).
	const anytimeCard = $derived(game.step.name === 'backup' ? 'back-up' : game.step.name === 'shield' ? 'shield' : null);
	const anytimePlayers = $derived(me !== 'watching' && anytimeCard && canPlayWildcard(game, me, anytimeCard, map, now) === null ? [me] : []);
	const iVote = $derived(!!vote && vote.voters.includes(you) && !(you in vote.votes));
	const voteFraction = $derived(vote ? Math.max(0, Math.min(1, (vote.deadline - now) / (CONFIG.voteSeconds * 1000))) : 0);
	const voteSecondsLeft = $derived(vote ? Math.max(0, Math.ceil((vote.deadline - now) / 1000)) : 0);

	// ---------- How the last answer went (shown on the next turn) ----------
	const result = $derived.by(() => {
		const r = room.lastResult;
		if (!r || game.step.name === 'check') return null;
		const lastTurn = game.log.findLastIndex((e) => e.type === 'turn');
		const before = game.log[lastTurn - 1];
		// A duel in progress: how the last answer was checked.
		if (game.attack && game.attack.country === r.country && game.attack.names.length > 0) return r;
		if (!before || (before.type !== 'claimed' && before.type !== 'failed') || before.country !== r.country) return null;
		return r;
	});
	const notice = $derived.by(() => {
		if (!result) return null;
		if (result.vote) return `Vote on ${result.person} for ${country(result.country)}: ${result.reason} → ${result.accepted ? 'accepted' : 'rejected'}.`;
		return result.accepted ? `✅ ${result.reason}` : `❌ ${result.person}: ${result.reason}`;
	});
	const suggestPrefill = $derived(
		room.lastResult && !room.lastResult.accepted && room.lastResult.category !== 'any'
			? { name: room.lastResult.person, country: room.lastResult.country, category: room.lastResult.category }
			: null,
	);
</script>

<Table
	{game}
	{map}
	{countryNames}
	{now}
	{me}
	{online}
	{message}
	{notice}
	ondraw={() => send({ t: 'draw' })}
	onpick={(country) => send({ t: 'pick', country })}
	onname={(person) => send({ t: 'name', person })}
	onplay={(_, wildcard, choices) =>
		send({ t: 'play', wildcard, country: choices?.country, give: choices?.give, category: choices?.category, player: choices?.player })}
	onarrange={(order) => send({ t: 'arrange', order })}
	oncategory={(category) => send({ t: 'category', category })}
	onbuy={(_, item, country) => send({ t: 'buy', item, ...(country ? { country } : {}) })}
	onattack={(country, free) => send({ t: 'attack', country, ...(free ? { free: true } : {}) })}
	onscout={(category) => send({ t: 'scout', category })}
	ongiveup={() => send({ t: 'giveup' })}
	onendturn={() => send({ t: 'endturn' })}
	onoffer={(offer) => send({ t: 'offer', ...offer })}
	onrespond={(_, accept) => send({ t: 'respond', accept })}
	onally={(_, accept) => send({ t: 'ally', accept })}
	onendalliance={() => send({ t: 'endalliance' })}
	ontagin={() => send({ t: 'tagin' })}
	onblitzcat={(category) => send({ t: 'blitzcat', category })}
	{anytimePlayers}
	race={me !== 'watching' ? raceSearch : undefined}
	name={game.step.name === 'name' && game.step.category !== 'friends-family' ? searchName : undefined}
>
	{#snippet actions()}
		<span class="room-code">Room {room.code}</span>
		{#if me === 'watching'}<span class="room-code">Watching</span>{/if}
		<SuggestPerson {countryNames} prefill={suggestPrefill} variant="ghost" />
	{/snippet}

	{#snippet check()}
		{#if game.step.name === 'check'}
			{@const step = game.step}
			{#if room.check}
				<!-- The automatic check is running -->
				<div class="checking">
					{#if room.check.image}<img src={room.check.image} alt="" width="64" height="64" />{/if}
					<div>
						<h2>{room.check.label}</h2>
						<p>🔎 Checking on Wikidata: {hint(step.category)} from {country(step.country)}?</p>
					</div>
				</div>
			{:else if vote}
				{#if step.category === 'friends-family'}
					<h2>Does everyone know {step.person}?</h2>
					<p class="muted">Friends &amp; Family: everyone must vote ✅ for the answer to count.</p>
				{:else}
					<h2>{step.person}</h2>
					<p class="reason">{vote.reason}</p>
					<p class="muted">
						Is {step.person}
						{hint(step.category)} from {country(step.country)}?
						{#if vote.voters.length === 1}
							{nameOfUser(vote.voters[0])} decides.
						{:else}
							It counts if more than half of the other players vote ✅.
						{/if}
					</p>
				{/if}
				{#if iVote}
					<div class="buttons">
						<button type="button" class="btn btn-accept" onclick={() => send({ t: 'vote', accept: true })}>✅ Yes</button>
						<button type="button" class="btn btn-reject" onclick={() => send({ t: 'vote', accept: false })}>❌ No</button>
					</div>
				{:else if you in vote.votes}
					<p><b>You voted {vote.votes[you] ? '✅' : '❌'}.</b> Waiting for the others…</p>
				{:else if you === answerer}
					<p><b>The others are voting on your answer…</b></p>
				{:else}
					<p>The players are voting…</p>
				{/if}
				<div class="timer" role="timer" aria-label="{voteSecondsLeft} seconds left to vote">
					<div class="timer-fill" style:width="{voteFraction * 100}%" class:low={voteSecondsLeft <= 3}></div>
					<span>{voteSecondsLeft} s</span>
				</div>
				<p class="muted small">
					Voted: {vote.voters.filter((id) => id in vote.votes).map(nameOfUser).join(', ') || 'nobody yet'}
					({Object.keys(vote.votes).length}/{vote.voters.length}). No vote in time counts as ✅.
				</p>
			{:else}
				<p>Checking…</p>
			{/if}
		{/if}
	{/snippet}

	{#snippet over()}
		{#if isHost}
			<button type="button" class="btn btn-primary btn-block" onclick={() => send({ t: 'lobby' })}>Back to the lobby</button>
		{:else}
			<p class="muted">Waiting for the host to start another game…</p>
		{/if}
		<SuggestPerson {countryNames} prefill={suggestPrefill} variant="ghost" />
		<a class="btn btn-ghost btn-block" href="/">Leave</a>
	{/snippet}
</Table>

<!-- Open Season online: everyone searches at once; one answer each is checked at a time. -->
{#snippet raceSearch()}
	{#if myRaceCheck}
		<p>🔎 Checking <b>{myRaceCheck}</b>…</p>
	{:else}
		{@render searchName()}
	{/if}
	{#if raceMiss}
		<p class="muted">❌ {raceMiss.person}: {raceMiss.reason}</p>
	{/if}
	{#if othersChecking.length > 0}
		<p class="muted small">Being checked: {othersChecking.map(([id, label]) => `${label} (${nameOfUser(id)})`).join(', ')}</p>
	{/if}
{/snippet}

<!-- Naming (not Friends & Family): type a name, search, pick the right person. -->
{#snippet searchName()}
	<form class="name-form search" onsubmit={search}>
		<label class="visually-hidden" for="person">Who do you name?</label>
		<input id="person" class="input" bind:value={query} autocomplete="off" placeholder="Type a name, e.g. Messi" maxlength="100" />
		<button type="submit" class="btn btn-primary" disabled={searching} aria-busy={searching}>{searching ? 'Searching…' : 'Search'}</button>
	</form>
	{#if shownCandidates}
		{#if shownCandidates.length === 0}
			<p class="muted">Nobody found for “{searchedFor}”. Try another spelling.</p>
		{:else}
			<p class="pick-hint">Pick the right person:</p>
			<ul class="candidates">
				{#each shownCandidates as person (person.id)}
					<li>
						<button type="button" class="candidate" onclick={() => pickPerson(person.id)}>
							{#if person.image}
								<img src={person.image} alt="" width="48" height="48" loading="lazy" />
							{:else}
								<span class="no-photo" aria-hidden="true">?</span>
							{/if}
							<span class="who">
								<b>{person.label}</b>
								{#if person.description}<small>{person.description}</small>{/if}
							</span>
						</button>
					</li>
				{/each}
			</ul>
		{/if}
	{/if}
{/snippet}

<style>
	.room-code {
		background: rgb(0 0 0 / 0.2);
		border-radius: 999px;
		padding: 4px 12px;
		font-weight: var(--weight-semibold);
		letter-spacing: 0.05em;
	}
	.small {
		font-size: var(--text-sm);
	}
	.reason {
		font-weight: var(--weight-semibold);
		color: var(--color-ink-muted);
	}
	.checking {
		display: flex;
		gap: 12px;
		align-items: center;
	}
	.checking img {
		width: 64px;
		height: 64px;
		object-fit: cover;
		border-radius: 10px;
		flex: none;
	}
	.name-form {
		display: flex;
		gap: 8px;
	}
	.name-form .input {
		flex: 1;
	}
	.pick-hint {
		font-weight: var(--weight-semibold);
	}
	.candidates {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 6px;
	}
	.candidate {
		width: 100%;
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 6px 10px;
		border: 2px solid var(--color-line-strong);
		border-radius: 12px;
		background: #fff;
		color: var(--color-ink);
		text-align: left;
		cursor: pointer;
	}
	.candidate:hover {
		border-color: var(--color-table);
		background: var(--color-panel-soft);
	}
	.candidate:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	.candidate img,
	.no-photo {
		width: 48px;
		height: 48px;
		flex: none;
		border-radius: 8px;
		object-fit: cover;
		background: #eee;
	}
	.no-photo {
		display: grid;
		place-items: center;
		color: #999;
		font-weight: var(--weight-bold);
	}
	.who {
		display: grid;
		min-width: 0;
	}
	.who small {
		color: var(--color-ink-muted);
	}
</style>
