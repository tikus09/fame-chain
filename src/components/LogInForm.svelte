<script lang="ts">
	// Log-in form. On success the server sets the session cookie,
	// then we go to `next` (the home page, or the page that sent you here).
	import { postJson } from '../lib/api-client';
	import PasswordField from './PasswordField.svelte';

	interface Props {
		/** Where to go after logging in. Already checked by the server (login.astro). */
		next?: string;
	}
	let { next = '/' }: Props = $props();

	let email = $state('');
	let password = $state('');

	let errorMessage = $state<string | null>(null);
	let submitting = $state(false);

	async function handleSubmit(event: SubmitEvent) {
		event.preventDefault();
		errorMessage = null;
		submitting = true;
		// "Wrong email or password." covers both mistakes, so nobody can find out which emails have accounts.
		const error = await postJson('/api/auth/login', { email, password });
		if (error) {
			errorMessage = error;
			submitting = false;
			return;
		}
		window.location.href = next;
	}
</script>

<form class="stack" onsubmit={handleSubmit}>
	<div class="field">
		<label class="field-label" for="login-email">Email</label>
		<!-- autocomplete="username": the email is what you log in with, and this
		     is the value password managers look for on log-in forms. -->
		<input class="input" id="login-email" name="email" type="email" bind:value={email} required autocomplete="username" />
	</div>

	<PasswordField label="Password" bind:value={password} autocomplete="current-password" />

	{#if errorMessage}
		<!-- role="alert" makes screen readers announce the error straight away -->
		<p class="alert alert-error" role="alert">{errorMessage}</p>
	{/if}

	<button type="submit" class="btn btn-primary btn-block" disabled={submitting} aria-busy={submitting}>
		{submitting ? 'Logging in…' : 'Log in'}
	</button>
</form>
