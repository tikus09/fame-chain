<script lang="ts">
	// Log out button for the header. The server decides WHEN to show it
	// (only when someone is logged in). This island only handles the click.
	let loggingOut = $state(false);

	async function logOut() {
		loggingOut = true;
		try {
			// Deletes the session in D1 and clears the cookie.
			await fetch('/api/auth/logout', { method: 'POST' });
		} finally {
			// Full page load, so the server renders the page as "logged out".
			window.location.href = '/';
		}
	}
</script>

<button type="button" class="btn btn-ghost" onclick={logOut} disabled={loggingOut} aria-busy={loggingOut}>
	{loggingOut ? 'Logging out…' : 'Log out'}
</button>
