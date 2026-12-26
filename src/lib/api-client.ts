// Browser side: sends a form's fields to one of our /api routes as JSON.
// Returns null when it worked, or the message to show when it didn't.
export async function postJson(path: string, body: Record<string, string>): Promise<string | null> {
	let response: Response;
	try {
		response = await fetch(path, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body),
		});
	} catch {
		return 'Could not reach the server. Check your connection and try again.';
	}
	if (response.ok) return null;
	const data = (await response.json().catch(() => null)) as { error?: string } | null;
	return data?.error ?? 'Something went wrong. Please try again.';
}
