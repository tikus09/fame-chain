<script lang="ts">
	// Change your display name (on /me). After saving, the page reloads so the
	// header shows the new name too.
	import { postJson } from '../lib/api-client';
	import { DISPLAY_NAME_MAX } from '../lib/users';

	interface Props {
		/** The current display name. */
		current: string;
	}
	let { current }: Props = $props();

	// Starts as the current name; the player edits it from there.
	// svelte-ignore state_referenced_locally
	let displayName = $state(current);
	let errorMessage = $state<string | null>(null);
	let submitting = $state(false);

	async function handleSubmit(event: SubmitEvent) {
		event.preventDefault();
		errorMessage = null;
		submitting = true;
		const error = await postJson('/api/me/display-name', { displayName });
		if (error) {
			errorMessage = error;
			submitting = false;
			return;
		}
		window.location.href = '/me?saved=name';
	}
</script>

<form class="stack" onsubmit={handleSubmit}>
	<div class="field">
		<label class="field-label" for="me-name">Display name</label>
		<input
			class="input"
			id="me-name"
			name="displayName"
			type="text"
			bind:value={displayName}
			required
			maxlength={DISPLAY_NAME_MAX}
			autocomplete="nickname"
			aria-describedby="me-name-hint"
		/>
		<p class="field-hint" id="me-name-hint">Shown to the other players at the table. Up to {DISPLAY_NAME_MAX} characters.</p>
	</div>

	{#if errorMessage}
		<p class="alert alert-error" role="alert">{errorMessage}</p>
	{/if}

	<button type="submit" class="btn btn-primary" disabled={submitting} aria-busy={submitting}>
		{submitting ? 'Saving…' : 'Save name'}
	</button>
</form>
