# Fame Chain: build plan

## Stack (same as top4, plus realtime)

| Part | Choice | Why |
|---|---|---|
| Frontend | **Astro + Svelte**, plain CSS | Same as top4 |
| Hosting | **Cloudflare Workers** (Astro Cloudflare adapter), deployed by GitHub Actions on merge to `main` | Same as top4 |
| Accounts | Email + password, sessions in **D1**, passwords hashed with Web Crypto (PBKDF2) | Same as top4. Every player has an account |
| Live game rooms | **Durable Objects + WebSockets**, one Durable Object per 5-letter room code | Holds the live game, the deck and the timers in one place |
| Saved data | **D1**: users, sessions, finished games, suggested people | Infinite-mode saves go in Durable Object storage |
| Tests | **Vitest** for the engine and the map data | The rules are the hardest part to get right |

## Architecture

```
Browser (Svelte)  ⇄  WebSocket  ⇄  Worker  →  RoomDurableObject (one per code, e.g. "KQ7XM")
                                             └─ holds GameState, deck, timers; runs the engine
shared/engine.ts   pure TypeScript rules (used by the server, and by local hot-seat mode)
shared/config.ts   every number: timers, card odds, prices, peace period
```

**The server is the boss.** Clients only send *intents* (`pickCountry`, `submitName`, `vote`,
`playWildcard`, `buy`…). The Durable Object checks them with the engine and broadcasts the new state.
The deck and the timers live only on the server, so nobody can cheat from the browser console.

## The board

The board is already traced from the owner's hand-drawn map. Don't rebuild it from other map data.

- `public/assets/map/board.json`: the drawing as SVG data in a 4096-wide space. `countries[]` has each
  country's `n` (name), `code` and `d` (SVG path; one path holds all of a country's pieces, so
  overseas territories and exclaves colour with it). Also `sea` (sea lines, drawn as strokes),
  `frames` (the gold inset boxes), `lenses` (the circled areas; clicking one zooms into its box),
  `deco` / `decoL` (dots and lines inside the circles), and `view` (the part of the drawing to show).
- `public/assets/map/countries.json`: the 200 countries (`code`, `name`), `neighbours` for each code, and
  `links` (each pair marked `land` or `sea`). This is the adjacency for the expansion and attack rules.
- `public/assets/map/board-preview.html`: the working preview (claiming, zoom, pinch, search, tally).
  Port its drawing and zoom code into a Svelte `<Board>` component.

Claimed countries turn from white to the owner's player colour. Every country has at least one
neighbour; a test should keep it that way.

## Screens

1. **Home**: sign in / sign up, Create room, Join with code.
2. **Lobby**: player seats in their colours, room settings (host only, rulebook section 10), Start.
3. **Table**: matches `public/assets/mockups/table-naming-turn.png`. Board in the centre, up to 5 seats
   around it with a names box each, the deck at the bottom. Cards from `public/assets/cards/` (`card-back`
   face down, flip to the category front; wildcards show their back from `public/assets/cards/wildcards/`).
   Fame and the shop appear in Slow-paced and Infinite.
4. **Friends & Family vote**: "Do you know this person?" ✅ ❌ (`table-friends-family-vote.png`).
5. **Game over**: winner, final empires, and a "Suggest a person" button.
6. **Suggestions review** (owner only): approve or reject suggested people.

## Phases (one branch and one PR each)

| # | Phase | Done when… |
|---|---|---|
| 0 | Project setup | Astro + Svelte site with a "Fame Chain" home page deploys to Cloudflare from GitHub Actions |
| 1 | Accounts | Sign up, sign in, sign out, profile name. Users and sessions in D1 |
| 2 | The board | `<Board>` shows the hand-drawn map, claim colours, zoom, search, insets; map data tests pass |
| 3 | Engine + hot-seat | Slow-paced core rules (turns, draw, claim next to your empire, peace period, timer, biggest empire wins) playable on one screen; Vitest tests |
| 4 | Online rooms | Create/join by code, lobby, live play over WebSocket, rejoin after refresh |
| 5 | Name checks | Wikipedia check (nationality + category), used-names list, Friends & Family vote, "Suggest a person" + review page |
| 6 | Wildcards | All 18 wildcards from rulebook section 6, one small group at a time |
| 7 | Fame, attacks, alliances | Fame income, the shop, attacks and duels, alliances, Passage and Buy-out: Slow-paced is complete |
| 8 | Fast-paced and Infinite | Chain-of-10 mode, and Infinite with save and resume |
| 9 | Polish | Card-flip animation, sounds, phone layout, game history |

Build Phase 3 before Phase 4: getting the rules right on one screen first makes the online part
mostly "send the actions over the wire".
