# AGENTS.md: rules for AI coding agents in this repo

## Project
**Fame Chain** is an online multiplayer world-map party game for 2 to 5 players. Players claim countries
by naming famous people from them. Read these before doing anything:
- `docs/GAME_RULES.md`: what the game is. **The rules are the source of truth.** If code and rules disagree, the rules win; ask the owner if a rule is unclear.
- `docs/BUILD_PLAN.md`: how it's built (stack, architecture, phases).
- `public/assets/`: the owner's card art, board map data and table mockups. Match this look.

## Workflow rules
- **Never commit or push to `main`.** Every change goes on its own branch and becomes a pull request.
  The only exception is the very first commit of the starter kit in Phase 0.
- Work **one phase at a time** (phase table in BUILD_PLAN.md). Don't start the next phase in the same PR.
- Before starting a phase, explain the plan in plain words: *what* you'll build and *why*. Then wait for a go-ahead.
- After finishing, summarise what changed, how to test it locally, and anything left to do.
- Whenever you change something the user can see, make sure the dev server is running and end your message with the exact local link to check it (e.g. http://localhost:4333/board), plus the live link (https://fame-chain.top4.workers.dev/...) for after merging.
- Never delete or reset real user accounts or data in the live database.

## Code rules
- Stack: Astro + Svelte, **plain CSS (no Tailwind)**, TypeScript, Cloudflare Workers + Durable Objects + D1.
- Game rules live in `shared/engine.ts` as **pure functions** (no DOM, no network) with Vitest tests.
- The server (Durable Object) is the boss. Clients send intents, never the new state.
- Every tunable number (timers, prices, card odds, peace period) goes in `shared/config.ts`.
- Countries are referenced by the `code` in `public/assets/map/countries.json` (ISO alpha-3, plus `ENG`, `SCT`,
  `WLS`, `NIR` for the UK nations and `XKX` for Kosovo). Neighbours come from that file too. Don't
  regenerate the map from other map data: `public/assets/map/board.json` is the owner's hand-drawn board.
- Passwords are hashed with the Workers built-in Web Crypto (PBKDF2), not a paid add-on.
- Keep dependencies few. Ask before adding a new package.
- Never commit secrets. Use `.dev.vars` locally and keep it in `.gitignore`.

## Design tokens
Categories: athletes `#75BC3F`, history & science `#00A1D8`, celebrities `#DAA520`,
friends & family `#FF3F17`, fictional `#7A229D`, wildcard `#F2A161`.
Table background `#AB0060` magenta, sea `#00A8FF`, unclaimed countries white with black borders,
gold inset frames `#B89D33`.
Player colours (in seat order): `#BAE5B7` mint, `#F2A160` orange, `#E5B4C7` pink, `#D9153B` red, `#4DC6BF` teal.
Font: Fredoka for UI text.
