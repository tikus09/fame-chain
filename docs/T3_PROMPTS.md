# Prompts to paste into T3 Code, one phase at a time

For each phase: paste the prompt, read the agent's plan, say go, test it, merge the PR, then move on.

---

### Phase 0: Project setup
```
Read AGENTS.md, docs/GAME_RULES.md and docs/BUILD_PLAN.md first.
This folder is a new project. First, make the initial commit of the starter kit as it is, straight to main,
and push it to my new empty GitHub repo tikus09/fame-chain (this is the only time anything goes to main).
Then on a new branch, set up Phase 0: Astro + Svelte with the Cloudflare adapter, TypeScript, Vitest, plain CSS.
Move assets/ into public/assets/ so the site can use them (keep the same folder names).
Make a simple home page titled "Fame Chain" on the magenta table background, with the five category cards
and the card back in a row, using the Fredoka font.
Add a GitHub Actions workflow that deploys to Cloudflare Workers on merge to main, the same way as my
top4 project (it's in the folder next to this one). Tell me which GitHub secrets I need to add.
Explain your plan before you start.
```

### Phase 1: Accounts
```
Phase 1 from docs/BUILD_PLAN.md: accounts. Look at how login works in my top4 project and do the same here:
email + password sign up, sign in, sign out, sessions in a D1 database, passwords hashed with Web Crypto PBKDF2.
Each user has a display name (shown at the table). Create the D1 database and migrations, and tell me
the wrangler commands you run. Add tests for the password hashing and session code.
Explain the plan first.
```

### Phase 2: The board
```
Phase 2: the board. Build a Svelte <Board> component from public/assets/map/board.json, porting the drawing,
zoom, pan, pinch and search code from public/assets/map/board-preview.html.
Countries are white with black borders; a claimed country fills with its owner's colour (all of its pieces).
Clicking a circled area zooms into its gold box. Props: owners (code → player colour), selectable codes
(highlight the countries the current player may pick), and an on:pick event.
Make a /board test page. Add Vitest tests on public/assets/map/countries.json: 200 countries, every code has
a shape in board.json, every country has at least one neighbour, neighbours are two-way, and the whole map is connected.
Explain the plan first.
```

### Phase 3: Engine and hot-seat game
```
Phase 3: write shared/config.ts and shared/engine.ts for Slow-paced mode, following docs/GAME_RULES.md:
turn steps (section 2), drawing a wildcard ends your turn, no hand limit, a name can be used once per game,
after a failed claim the next player may try the same country, picking a country (section 4, using
neighbours from countries.json), the peace period (no attacks until everyone has had 4 turns), the game clock
(1 hour by default) and the biggest empire wins. For now, a "Accept / Reject" button stands in for the name check.
Leave wildcards, Fame and attacks as typed stubs. Write Vitest tests for every rule.
Then build a local hot-seat game for 2–5 players on one screen with the table layout from
public/assets/mockups/table-naming-turn.png, using <Board>.
Explain the plan first.
```

### Phase 4: Online rooms
```
Phase 4: online rooms. Create a RoomDurableObject (one per 5-letter room code) using WebSockets with the
hibernation API. Signed-in players can create a room or join with a code. Lobby: seats in player colours,
host-only room settings (rulebook section 10), Start button. Refreshing rejoins the same seat.
The server runs shared/engine.ts and broadcasts state; the turn timer and game clock use Durable Object alarms.
Explain how Durable Objects and WebSockets work as you go, then test with 3 browser windows.
```

### Phase 5: Name checks and suggestions
```
Phase 5: replace the Accept/Reject stand-in with the real check from rulebook section 3.
The server looks the name up on Wikipedia/Wikidata and checks the person exists, their nationality matches the
country (people with several nationalities fit all of them) and they fit the category.
Friends & Family uses the unanimous vote screen from table-friends-family-vote.png.
Add the "Suggest a person" button: suggestions go into a D1 table, and an owner-only page lets me approve or reject them.
Tests first for the matching rules.
```

### Phase 6: Wildcards
```
Phase 6: wildcards from rulebook section 6, using the card art in public/assets/cards/wildcards/.
Do them in small groups, tests first: KnowItAll, Passport, Double Trouble, Back-Up first; then Attack, Navy,
Revolution, Swap, Open Season; then Betrayal, Alliance, Fortress, Sabotage, Spy, Reverse, Jackpot, Embargo, Shield.
Each card is a button on screen with its short explanation.
```

### Phase 7: Fame, attacks and alliances
```
Phase 7: finish Slow-paced mode with rulebook sections 7, 8 and 9: attacks and duels, alliances, Fame income,
the shop (all prices in shared/config.ts), Passage and Buy-out when you're boxed in. Tests first.
```

### Phase 8: Fast-paced and Infinite
```
Phase 8: add the other two modes from rulebook section 5. Fast-paced: first to a chain of 10 connected countries,
no Fame; when boxed in, keep drawing until a wildcard helps. Infinite: no clock, Fame and shop on,
the game saves in the Durable Object so the same players can come back to the same room code later.
```
