<script lang="ts">
	// Sign-up form. On success the server logs the new player in (sets the
	// session cookie), then we go to `next`.
	import { postJson } from '../lib/api-client';
	import { PASSWORD_MAX, PASSWORD_MIN } from '../lib/password';
	import { DISPLAY_NAME_MAX } from '../lib/users';
	import PasswordField from './PasswordField.svelte';

	interface Props {
		/** Where to go after signing up. Already checked by the server (signup.astro). */
		next?: string;
	}
	let { next = '/' }: Props = $props();

	let displayName = $state('');
	let email = $state('');
	let password = $state('');

	let errorMessage = $state<string | null>(null);
	let submitting = $state(false);

	async function handleSubmit(event: SubmitEvent) {
		event.preventDefault();
		errorMessage = null;
		submitting = true;
		// The server checks every field again (src/lib/users.ts) and explains what's wrong.
		const error = await postJson('/api/auth/signup', { displayName, email, password });
		if (error) {
			errorMessage = error;
			submitting = false;
			return;
		}
		// Full page load, so the whole site sees the new session cookie.
		window.location.href = next;
	}
</script>

<form class="stack" onsubmit={handleSubmit}>
	<div class="field">
		<label class="field-label" for="signup-name">Display name</label>
		<input
			class="input"
			id="signup-name"
			name="displayName"
			type="text"
			bind:value={displayName}
			required
			maxlength={DISPLAY_NAME_MAX}
			autocomplete="nickname"
			aria-describedby="signup-name-hint"
		/>
		<p class="field-hint" id="signup-name-hint">Shown to the other players at the table. You can change it later.</p>
	</div>

	<div class="field">
		<label class="field-label" for="signup-email">Email</label>
		<input
			class="input"
			id="signup-email"
			name="email"
			type="email"
			bind:value={email}
			required
			autocomplete="email"
			aria-describedby="signup-email-hint"
		/>
		<p class="field-hint" id="signup-email-hint">Only used to log in. Never shown to anyone.</p>
	</div>

	<!-- autocomplete="new-password" lets password managers suggest a strong one -->
	<PasswordField
		label="Password"
		bind:value={password}
		autocomplete="new-password"
		minlength={PASSWORD_MIN}
		maxlength={PASSWORD_MAX}
		hint={`At least ${PASSWORD_MIN} characters.`}
	/>

	{#if errorMessage}
		<p class="alert alert-error" role="alert">{errorMessage}</p>
	{/if}

	<button type="submit" class="btn btn-primary btn-block" disabled={submitting} aria-busy={submitting}>
		{submitting ? 'Creating account…' : 'Create account'}
	</button>
</form>
