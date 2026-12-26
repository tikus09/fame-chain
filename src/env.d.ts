// Types for Astro.locals: what the middleware (src/middleware.ts) stores for each request.
declare namespace App {
	interface Locals {
		/** The logged-in user, or null if nobody is logged in. */
		user: import('./lib/session').SessionUser | null;
		/** The current session (expiry date etc.), or null if nobody is logged in. */
		session: import('./lib/session').Session | null;
	}
}
