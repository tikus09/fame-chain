// The game's owner: the account whose email is the ADMIN_EMAIL setting.
// Set it with: npx wrangler secret put ADMIN_EMAIL   (and in .dev.vars for local development)
// It's a secret rather than a "var" in wrangler.jsonc, so the email isn't in the repository.
import { env } from 'cloudflare:workers';
import type { SessionUser } from './session';

export function isAdmin(user: SessionUser | null | undefined): boolean {
	const adminEmail = (env as unknown as { ADMIN_EMAIL?: string }).ADMIN_EMAIL?.trim().toLowerCase();
	return !!user && !!adminEmail && user.email.toLowerCase() === adminEmail;
}
