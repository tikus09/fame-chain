// @ts-check
import { defineConfig, fontProviders } from 'astro/config';

import svelte from '@astrojs/svelte';

import cloudflare from '@astrojs/cloudflare';

// https://astro.build/config
export default defineConfig({
  integrations: [svelte()],

  // Fonts. Astro downloads the font files when the site is built and serves
  // them from our own site, so visitors never contact Google (faster, more private).
  // Use the font in CSS with var(--font-fredoka); see src/styles/tokens.css.
  fonts: [
    {
      provider: fontProviders.google(),
      name: 'Fredoka',
      cssVariable: '--font-fredoka',
      // Fredoka is a "variable font": one file holds every weight from 300 to 700.
      weights: ['300 700'],
      styles: ['normal'],
      subsets: ['latin'],
      fallbacks: ['system-ui', 'sans-serif'],
    },
  ],

  // Build every page on the server, per request, so later phases can show who
  // is logged in. A page can opt back in to being built ahead of time with:
  // export const prerender = true;
  output: 'server',

  adapter: cloudflare({
    // Serve images as-is. We don't need Cloudflare Images (an extra service).
    imageService: 'passthrough',
  }),

  // Turn off Astro's built-in sessions (they would need an extra KV namespace).
  // Accounts and sessions come in Phase 1, stored in D1.
  session: false,
});
