# Fame Chain: starter kit

Everything T3 Code needs to start building the game.

## What's inside
- `AGENTS.md`: rules the agent follows (branches and PRs, plain CSS, design colours, country codes)
- `docs/GAME_RULES.md`: the full rulebook (the source of truth)
- `docs/BUILD_PLAN.md`: stack, architecture, the board data, phases 0–9
- `docs/T3_PROMPTS.md`: a ready-to-paste prompt for each phase
- `public/assets/map/board.json`: the hand-drawn board as SVG data (200 countries, sea lines, gold inset boxes)
- `public/assets/map/countries.json`: country codes, names and neighbours (land borders and sea lines)
- `public/assets/map/board-preview.html`: the clickable preview of the board
- `public/assets/cards/`: category fronts, card back, and the 18 wildcard backs (`wildcards/`), SVG and PNG
- `public/assets/mockups/`: the table layout and the Friends & Family vote screen

## Run it locally
Needs Node.js (version in `.nvmrc`).

```
npm install
npm run db:migrate:local   # create the tables in your local copy of the database (first time, and after new migrations)
npm run dev                # site at http://localhost:4321
npm test                   # Vitest tests
npm run check              # type check (.astro and .svelte files)
npm run build              # production build into dist/
```

Merging a pull request into `main` deploys to Cloudflare Workers (`.github/workflows/deploy.yml`).
The deploy first applies any new database migrations to the live D1 database.
Every pull request runs the type check, tests and build first (`.github/workflows/checks.yml`).

## The board
`src/components/Board.svelte` draws `public/assets/map/board.json` (ported from `board-preview.html`):
zoom (wheel, buttons, pinch), drag to pan, search, and the gold inset boxes.

```svelte
<Board owners={{ FRA: '#BAE5B7' }} selectable={['ESP', 'ITA']} onpick={(code) => claim(code)} />
```

- `owners`: country code → player colour (all of a country's pieces fill together).
- `selectable` (optional): the countries the current player may pick; they pulse yellow and only they can be picked.
- `onpick(code)`: called when a country is clicked or tapped (a drag doesn't count).

Try it at `/board`. The zoom and pan maths is in `src/lib/board.ts`.

## The rules engine and the hot-seat game
- `shared/config.ts`: every tunable number (card odds, timers, peace period, colours, the 18 wildcards).
- `shared/engine.ts`: the Slow-paced rules as pure functions. Each action (`draw`, `pick`, `submitName`,
  `resolveCheck`) takes the state and returns a new one, with randomness and the time passed in, so the
  server can run the same code later.
- `tests/engine.test.ts`: a test for every rule, named after the rulebook section.
- `/play`: a hot-seat game for 2–5 players on one screen. Accept / Reject buttons stand in for the
  Wikipedia check until Phase 5. The game is saved in the browser, so a refresh doesn't lose it.

## Online rooms
- `src/worker.ts`: the Worker entry. `/api/rooms/<CODE>/ws` (a player's WebSocket) is checked here
  (signed in, from our own site) and handed to that room's Durable Object; everything else goes to Astro.
- `src/server/room-object.ts`: `RoomDurableObject`, one per 5-letter room code. Runs the rules, keeps the
  room in its storage, uses WebSocket hibernation, and uses alarms for the answer timer, the vote timer,
  away players and the game clock. Clients only send intents; it sends everyone the new state.
- `shared/room.ts`: the room rules as pure functions (seats, colours, host settings, start, voting,
  reconnecting, away turns), tested in `tests/room.test.ts`.
- Until the Wikipedia check (Phase 5), the other players vote on each answer: more than half must say ✅
  (with 2 players the opponent decides), Friends & Family must be unanimous, a missing vote counts as ✅.

**Try it with three players on one computer.** Each player needs their own account and their own cookies,
so use three separate browser sessions: for example a normal Chrome window, a Chrome incognito window, and
Edge or Firefox (or three Chrome profiles). In each one, sign up with a different email at
`http://localhost:4321/signup`. Then: player 1 presses **Create room** and copies the link; player 2 opens
the link; player 3 types the code into **Join with code**. The host presses **Start the game**.

## Name checks (online rooms)
The player types a name, picks the right person from up to 5 Wikipedia results, and the room checks
them with Wikidata: real person (or fictional character), nationality, and category. Everyone sees the
result with the reason, e.g. "✅ Lionel Messi: Argentina, association football player".
- `shared/name-check-rules.ts`: **the rules you can edit**: old countries → today's, UK nations,
  territories, which kinds of nationality count, and the occupations for each category.
- `shared/wikidata.ts`: collects a person's facts and judges them. `src/server/wikimedia.ts`: the
  Wikipedia/Wikidata requests (with a proper User-Agent), cached in D1 (`wikimedia_cache`).
- If the check can't decide (no data, Wikimedia down or slow), the table votes instead.
  Friends & Family is always a unanimous vote.
- "Once per game" goes by the Wikidata ID, so "Messi" and "Lionel Messi" are the same person.
- Tests use saved real answers (`tests/fixtures/wikidata-cache.json`), so they don't need the internet.
  To refresh them: `RECORD_WIKIDATA=1 npx vitest run tests/live`.

**Suggest a person**: players can suggest someone the check got wrong (button in the game and on the
game-over screen). The owner reviews them at `/admin/suggestions`; approved people go into `extra_people`
and are checked before Wikipedia. The owner is the account whose email is the `ADMIN_EMAIL` setting:
`npx wrangler secret put ADMIN_EMAIL` on Cloudflare, and `ADMIN_EMAIL=...` in `.dev.vars` locally
(see `.dev.vars.example`).

## Wildcards (Phases 6a and 6b)
Twelve wildcards work in online rooms and in `/play`: KnowItAll, Passport, Double Trouble, Back-Up (6a) and
Revolution, Swap, Open Season, Fortress, Sabotage, Spy, Reverse, Shield (6b). Your hand shows your cards
(art in `public/assets/cards/wildcards/`); tap one to read it and play it when the rules allow. Cards that
target something (Fortress, Revolution, Swap, Sabotage) then ask you to pick on the map.
The rules are in `shared/engine.ts` (`canPlayWildcard`, `wildcardTargets`, `playWildcard`, `arrangeSpy`,
`resolveRace`), tested in `tests/wildcards.test.ts` and `tests/wildcards6b.test.ts`. After every failed
claim there's a short Back-Up pause for everyone (`CONFIG.backUpSeconds`), and whenever Revolution or Swap
targets a country there's a short Shield pause (`CONFIG.shieldSeconds`). Online, Open Season is a race:
everyone searches at once and the first accepted answer wins. Jackpot and Embargo came with Phase 7a;
Attack and Navy came with attacks (7b); Alliance and Betrayal with alliances (7c): all 18 can be played.

**Test mode** (host setting in the lobby, and in the `/play` setup): every player starts with one of each
playable wildcard and `CONFIG.testModeFame` Fame, there's no peace period, and the table shows a TEST MODE badge.
Set `CONFIG.testModeAvailable` to `false` to hide it.

## Fame and the shop (Phase 7a, Slow-paced)
Fame income (rulebook 9.2) is collected at the start of each turn and shown at each seat (with a "+N" pop and
next turn's income). The **Shop** on your turn sells a Wildcard, a Re-roll (always a different category) and Extra time (9.6). When you're
boxed in, a **Boxed in** panel offers each blocking neighbour a **Passage** or a **Buy-out** (4.8); they accept or
refuse. Prices and limits are in `CONFIG` (`shopPrices`, `fameIncome`, `passageTurns`, `offerSeconds`,
`maxOffersPerTurn`). The rules are `fameIncome`, `buy`, `makeOffer` and `respondOffer` in `shared/engine.ts`,
tested in `tests/fame.test.ts`.

## Attacks and duels (Phase 7b, Slow-paced)
At the start of your turn you can attack instead of claiming (rulebook 7 and 9.4): ⚔️ **Attack** costs 3 Fame
(a Castle 3 more), or play the Attack or Navy wildcard. Every attack starts with the 6 s Shield pause; Fortress
countries can't be attacked. The duel (7.4) alternates answers, 15 s each, in one category (never Friends &
Family); the first wrong answer, timeout or "Give up" loses. The defender's skips (Wall/Fort/Castle, plus
Reinforcements bought during the duel) are used automatically. The winner gets the country (defences one level
lower) or reparations (7.5), and +2 Fame on their next turn. The shop sells the army upgrades (Veterans,
Scouts, Blitzkrieg in order; Navy any time) and the defences. Everyone sees the attack on the map (the
country in red, the attacker's countries next to it dashed), a duel panel, and a feed line with the result.
The rules are `attack`, `attackTargets`, `chooseScoutCategory`, `giveUp` and `endTurnAfterAttack` in
`shared/engine.ts`, tested in `tests/attacks.test.ts`. Online, a duel answer the check can't decide is voted
on by players outside the duel only (with none, it counts).

## Alliances and Blitz (Phase 7c, Slow-paced)
The **Alliance** wildcard offers an alliance to a player who isn't in one (20 s to accept; the card is used
up either way). Allies can't Attack, Revolution, Swap or Sabotage each other; their countries count as
connected (you can claim next to your ally's countries and attack countries that border them); once per duel
you can **Tag in** and answer for your ally; and if their empires together form a chain of 15 when the time
runs out, they win together (8.3). Either ally can **End alliance** at the start of their turn, or play
**Betrayal**: the alliance ends and they duel the former ally for one of their countries (+15 s per answer).
Alliances show on the seats ("🤝 Allied with…", with the shared chain) and on the map (dashed gold outlines).

**Attack style** (room setting, 7.6): Duel (default) or **Blitz**. In a Blitz the attacker names one person
from the target country for each of Athletes, History & Science, Celebrities and Fictional Characters
(Friends & Family can't be checked automatically) within 60 s. A rejected name can be retried; the clock
stops while a name is searched and checked; each defence level and Reinforcements take 10 s off (never below
20 s); Veterans adds 5 s per category. Betrayal is always a duel. The numbers are in `CONFIG`
(`allianceOfferSeconds`, `allianceWinChain`, `betrayalExtraSeconds`, `blitz…`); the rules are in
`shared/engine.ts`, tested in `tests/alliances.test.ts`.

## Empire Score (5.3)
Starred countries (2 points) and each country's continent come from `public/assets/map/countries.json`
(`starred`, `continent`), read by `shared/config.ts`. A whole continent adds its bonus to the score and to
Fame income. Each seat shows the current score, and the game-over screen shows each player's breakdown.
Tested in `tests/score.test.ts`.

## Accounts
Email + password, written by hand (no auth library):
- `src/lib/password.ts`: PBKDF2-SHA256 hashing with the built-in Web Crypto API.
- `src/lib/session.ts`: sessions in D1. The cookie holds a random token; the database keeps only its SHA-256.
  Sessions last 30 days and renew while you keep playing.
- `src/lib/users.ts`: sign up, log in, change display name.
- `src/middleware.ts`: reads the cookie on every request and sets `Astro.locals.user`.
- `migrations/`: the D1 tables. Add a change with `npx wrangler d1 migrations create DB <name>`;
  never edit a migration that is already live.
