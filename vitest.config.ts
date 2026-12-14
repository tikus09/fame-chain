import { defineConfig } from 'vitest/config';

// Unit tests for the game engine and the map data. They run in plain Node:
// no browser, no Cloudflare.
export default defineConfig({
	test: {
		include: ['tests/**/*.test.ts', 'shared/**/*.test.ts'],
	},
});
