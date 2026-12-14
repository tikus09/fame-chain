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
npm run dev      # site at http://localhost:4321
npm test         # Vitest tests
npm run check    # type check (.astro and .svelte files)
npm run build    # production build into dist/
```

Merging a pull request into `main` deploys to Cloudflare Workers (`.github/workflows/deploy.yml`).
Every pull request runs the type check, tests and build first (`.github/workflows/checks.yml`).
