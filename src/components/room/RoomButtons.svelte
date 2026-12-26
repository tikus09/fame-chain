<script lang="ts">
	// Home page: "Create room" and "Join with code" (signed-in players only).
	import { parseRoomCode } from '../../../shared/room';

	let code = $state('');
	let creating = $state(false);
	let error = $state<string | null>(null);

	async function create() {
		creating = true;
		error = null;
		try {
			const response = await fetch('/api/rooms', { method: 'POST' });
			const data = (await response.json().catch(() => ({}))) as { code?: string; error?: string };
			if (!response.ok || !data.code) throw new Error(data.error ?? 'Could not create a room.');
			location.href = `/room/${data.code}`;
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not create a room.';
			creating = false;
		}
	}

	function join(event: SubmitEvent) {
		event.preventDefault();
		const clean = parseRoomCode(code);
		if (!clean) {
			error = 'Room codes have 5 letters and numbers, like KQ7XM.';
			return;
		}
		location.href = `/room/${clean}`;
	}
</script>

<div class="rooms">
	<button type="button" class="btn btn-light big" onclick={create} disabled={creating} aria-busy={creating}>
		{creating ? 'Creating…' : 'Create room'}
	</button>
	<form class="join" onsubmit={join}>
		<label class="visually-hidden" for="join-code">Room code</label>
		<input
			id="join-code"
			class="input"
			bind:value={code}
			placeholder="Room code"
			maxlength="7"
			autocomplete="off"
			autocapitalize="characters"
			spellcheck="false"
		/>
		<button type="submit" class="btn btn-ghost">Join with code</button>
	</form>
	{#if error}<p class="alert alert-error" role="alert">{error}</p>{/if}
</div>

<style>
	.rooms {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		align-items: center;
		gap: var(--space-3);
	}
	.big {
		font-size: var(--text-lg);
		padding: 0 var(--space-6);
	}
	.join {
		display: flex;
		gap: var(--space-2);
	}
	.join .input {
		width: 9rem;
		text-transform: uppercase;
		letter-spacing: 0.1em;
		font-weight: var(--weight-semibold);
	}
	.alert {
		flex-basis: 100%;
		max-width: 28rem;
	}
</style>
