<script lang="ts">
	// "Suggest a person" (rulebook 3.6): if the check rejects someone you're sure
	// is right, suggest them. The owner reviews suggestions at /admin/suggestions;
	// approved people are accepted in future games.
	import { CATEGORY_NAMES, type Category } from '../../../shared/config';
	import { postJson } from '../../lib/api-client';

	interface Props {
		countryNames: Record<string, string>;
		/** Filled in from the last rejected answer, if any. */
		prefill?: { name?: string; country?: string; category?: Category } | null;
		/** Button style. */
		variant?: 'ghost' | 'light' | 'primary';
	}
	let { countryNames, prefill = null, variant = 'ghost' }: Props = $props();

	const categories: Category[] = ['athletes', 'history-science', 'celebrities', 'fictional'];
	const countries = $derived(Object.entries(countryNames).sort((a, b) => a[1].localeCompare(b[1])));

	let dialog = $state<HTMLDialogElement>();
	let name = $state('');
	let country = $state('');
	let category = $state<string>('athletes');
	let note = $state('');
	let sending = $state(false);
	let error = $state<string | null>(null);
	let sent = $state(false);

	function open() {
		name = prefill?.name ?? '';
		country = prefill?.country ?? '';
		category = prefill?.category && prefill.category !== 'friends-family' ? prefill.category : 'athletes';
		note = '';
		error = null;
		sent = false;
		dialog?.showModal();
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		sending = true;
		error = await postJson('/api/suggestions', { name, country, category, note });
		sending = false;
		if (!error) sent = true;
	}
</script>

<button type="button" class="btn btn-{variant}" onclick={open}>Suggest a person</button>

<dialog bind:this={dialog} class="panel" aria-labelledby="suggest-heading">
	{#if sent}
		<h2 id="suggest-heading">Thanks!</h2>
		<p>The game’s owner will review <strong>{name}</strong>. If they’re right, they’ll be accepted in future games.</p>
		<button type="button" class="btn btn-primary" onclick={() => dialog?.close()}>Close</button>
	{:else}
		<h2 id="suggest-heading">Suggest a person</h2>
		<p class="muted">Sure someone is right but the check said no? Tell the game’s owner. Correct suggestions are accepted in future games.</p>
		<form class="stack" onsubmit={submit}>
			<label class="field">
				<span class="field-label">Name</span>
				<input class="input" bind:value={name} required maxlength="100" autocomplete="off" />
			</label>
			<label class="field">
				<span class="field-label">Country</span>
				<select class="input" bind:value={country} required>
					<option value="" disabled>Pick a country</option>
					{#each countries as [code, label] (code)}
						<option value={code}>{label}</option>
					{/each}
				</select>
			</label>
			<label class="field">
				<span class="field-label">Category</span>
				<select class="input" bind:value={category}>
					{#each categories as c (c)}
						<option value={c}>{CATEGORY_NAMES[c]}</option>
					{/each}
				</select>
			</label>
			<label class="field">
				<span class="field-label">Note (optional)</span>
				<textarea class="input" bind:value={note} maxlength="500" rows="2" placeholder="E.g. a link, or why they fit"></textarea>
			</label>
			{#if error}<p class="alert alert-error" role="alert">{error}</p>{/if}
			<div class="buttons">
				<button type="submit" class="btn btn-primary" disabled={sending} aria-busy={sending}>{sending ? 'Sending…' : 'Send suggestion'}</button>
				<button type="button" class="btn btn-ghost" onclick={() => dialog?.close()}>Cancel</button>
			</div>
		</form>
	{/if}
</dialog>

<style>
	dialog {
		width: min(100% - 32px, 28rem);
		border: 0;
		padding: var(--space-6);
	}
	dialog::backdrop {
		background: rgb(0 0 0 / 0.55);
	}
	h2 {
		margin: 0 0 var(--space-2);
		font-size: var(--text-xl);
	}
	p {
		margin: 0 0 var(--space-4);
	}
	textarea.input {
		resize: vertical;
		min-height: 3.5rem;
	}
	.btn-ghost {
		color: inherit;
	}
	dialog .btn-ghost {
		color: var(--color-ink);
	}
</style>
