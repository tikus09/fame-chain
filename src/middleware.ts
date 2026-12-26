// Middleware: runs on the server BEFORE every page and API route.
// It reads the visitor's session cookie, looks the session up in D1 and
// stores the answer in `locals`, so any page can read Astro.locals.user.
import { defineMiddleware } from 'astro:middleware';
import { env } from 'cloudflare:workers';
import { clearSessionCookie, setSessionCookie } from './lib/request';
import { SESSION_COOKIE, validateSession } from './lib/session';

export const onRequest = defineMiddleware(async (context, next) => {
	// Start with "nobody is logged in".
	context.locals.user = null;
	context.locals.session = null;

	// Pages built ahead of time have no visitor (and no cookie): nothing to check.
	if (context.isPrerendered) return next();

	const token = context.cookies.get(SESSION_COOKIE)?.value;
	if (token) {
		const result = await validateSession(env.DB, token);
		if (result) {
			context.locals.user = result.user;
			context.locals.session = result.session;
			// Renewed: send the cookie again, so the browser keeps it 30 more days too.
			if (result.renewed) setSessionCookie(context.cookies, context.url, token, result.session.expiresAt);
		} else {
			// Logged out elsewhere, or expired: remove the useless cookie.
			clearSessionCookie(context.cookies);
		}
	}

	return next();
});
