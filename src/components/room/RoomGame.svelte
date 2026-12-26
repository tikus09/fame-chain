<script lang="ts">
	// An online game: the same table as the hot-seat game, but the server runs
	// the rules. Clicks become intents sent to the room; the check step is the
	// other players' ✅ / ❌ vote.
	import Table from '../play/Table.svelte';
	import { CATEGORY_HINTS, CONFIG } from '../../../shared/config';
	import { currentPlayerId, getPlayer, type MapData } from '../../../shared/engine';
	import { playerOfUser, userOfPlayer, type Intent, type RoomState } from '../../../shared/room';

	interface Props {
		room: RoomState;
		you: string;
		map: MapData;
		countryNames: Record<string, string>;
		/** The server's time now. */
		now: number;
		message: string | null;
		send: (intent: Intent) => void;
	}
	let { room, you, map, countryNames, now, message, send }: Props = $props();

	const game = $derived(room.game!);
	const me = $derived(playerOfUser(room, you) ?? 'watching');
	const isHost = $derived(room.hostId === you);
	const country = (code: string) => countryNames[code] ?? code;
	const nameOfUser = (userId: string) => {
		const i = room.seats.findIndex((s) => s.userId === userId);
		return i >= 0 ? getPlayer(game, `p${i + 1}`).name : 'Someone';
	};

	const online = $derived(Object.fromEntries(room.seats.map((s, i) => [`p${i + 1}`, room.online.includes(s.userId)])));

	const vote = $derived(room.vote);
	const answerer = $derived(userOfPlayer(room, currentPlayerId(game)));
	const iVote = $derived(!!vote && vote.voters.includes(you) && !(you in vote.votes));
	const voteFraction = $derived(vote ? Math.max(0, Math.min(1, (vote.deadline - now) / (CONFIG.voteSeconds * 1000))) : 0);
	const voteSecondsLeft = $derived(vote ? Math.max(0, Math.ceil((vote.deadline - now) / 1000)) : 0);

	const notice = $derived.by(() => {
		const v = room.lastVote;
		if (!v || game.step.name === 'check') return null;
		// Only for the turn right after the vote (the vote's result is the last thing before this turn began).
		const lastTurn = game.log.findLastIndex((e) => e.type === 'turn');
		const before = game.log[lastTurn - 1];
		if (!before || (before.type !== 'claimed' && before.type !== 'failed') || before.country !== v.country) return null;
		const parts = [`${v.yes} ✅`, `${v.no} ❌`];
		const missing = v.missing > 0 ? ` (${v.missing} didn’t vote, counted as ✅)` : '';
		return `Vote on ${v.person} for ${country(v.country)}: ${parts.join(' ')}${missing} → ${v.accepted ? 'accepted' : 'rejected'}.`;
	});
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
>
	{#snippet actions()}
		<span class="room-code">Room {room.code}</span>
		{#if me === 'watching'}<span class="room-code">Watching</span>{/if}
	{/snippet}

	{#snippet check()}
		{#if game.step.name === 'check'}
			{@const step = game.step}
			{#if step.category === 'friends-family'}
				<h2>Does everyone know {step.person}?</h2>
				<p class="muted">Friends &amp; Family: everyone must vote ✅ for the answer to count.</p>
			{:else}
				<h2>{step.person}</h2>
				<p class="muted">
					Is {step.person}
					{CATEGORY_HINTS[step.category].toLowerCase()} from {country(step.country)}?
					{#if vote && vote.voters.length === 1}
						{nameOfUser(vote.voters[0])} decides.
					{:else}
						It counts if more than half of the other players vote ✅.
					{/if}
				</p>
			{/if}

			{#if vote}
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
			{/if}
		{/if}
	{/snippet}

	{#snippet over()}
		{#if isHost}
			<button type="button" class="btn btn-primary btn-block" onclick={() => send({ t: 'lobby' })}>Back to the lobby</button>
		{:else}
			<p class="muted">Waiting for the host to start another game…</p>
		{/if}
		<a class="btn btn-ghost btn-block" href="/">Leave</a>
	{/snippet}
</Table>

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
</style>
