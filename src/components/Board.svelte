<script lang="ts">
	// The game board: the owner's hand-drawn world map (public/assets/map/board.json).
	// Ported from public/assets/map/board-preview.html: same drawing, zoom
	// (wheel, buttons, pinch), drag to pan, search, and the gold inset boxes
	// (click a circled area to zoom into its box).
	//
	//   <Board owners={{ FRA: '#BAE5B7' }} selectable={['ESP', 'ITA']} onpick={(code) => ...} />
	import { onMount } from 'svelte';
	import {
		clampView,
		fitView,
		panView,
		screenToBoard,
		zoomView,
		type BoardData,
		type View,
	} from '../lib/board';

	interface Props {
		/** Who owns what: country code → the owner's player colour. Countries not listed are white. */
		owners?: Record<string, string>;
		/**
		 * Countries the current player may pick. They get a pulsing yellow tint and
		 * only they can be picked. Leave it out to let every country be picked.
		 */
		selectable?: readonly string[];
		/** Called with the country code when a country is clicked or tapped (not dragged). */
		onpick?: (code: string) => void;
		/** Extra tooltip text per country, e.g. the owner's name: code → text. */
		ownerNames?: Record<string, string>;
		/** Where the board data comes from. */
		src?: string;
		/** Small markers on countries, e.g. a Fortress with the rounds left: code → { icon, text, label }. */
		badges?: Record<string, { icon: string; text: string; label: string }>;
		/** Countries outlined for everyone: an attack, 'target' (red) and 'attacker' (dashed); 'ally' (dashed gold): in an alliance. */
		highlights?: Record<string, 'target' | 'attacker' | 'ally'>;
	}

	let { owners = {}, selectable, onpick, ownerNames = {}, src = '/assets/map/board.json', badges = {}, highlights = {} }: Props = $props();

	let board = $state<BoardData | null>(null);
	let failed = $state(false);
	let full: View = [0, 0, 1, 1];
	let view = $state<View>([0, 0, 1, 1]);

	let svg = $state<SVGSVGElement>();
	let frame = $state<HTMLDivElement>();

	const selectableSet = $derived(selectable ? new Set(selectable) : null);
	const names = $derived(board ? [...new Set(board.countries.map((c) => c.n))].sort((a, b) => a.localeCompare(b)) : []);
	const byName = $derived(new Map((board?.countries ?? []).map((c) => [c.n, c])));
	const nameByCode = $derived(new Map((board?.countries ?? []).map((c) => [c.code, c.n])));

	onMount(async () => {
		try {
			const response = await fetch(src);
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			const data = (await response.json()) as BoardData;
			full = data.view;
			view = [...data.view];
			board = data;
		} catch (error) {
			console.error('Board failed to load', error);
			failed = true;
		}
	});

	// ---------- Tooltip ----------
	let tip = $state<{ text: string; x: number; y: number } | null>(null);

	function showTip(text: string, event: PointerEvent) {
		if (!frame) return;
		const r = frame.getBoundingClientRect();
		tip = { text, x: event.clientX - r.left, y: event.clientY - r.top };
	}

	// ---------- Zoom and pan (same behaviour as the preview) ----------
	const points = new Map<number, [number, number]>();
	let moved = false;
	let dragging = $state(false);
	let start: { x: number; y: number; view: View; target: EventTarget | null } | null = null;
	let pinch: { distance: number; view: View } | null = null;

	function zoomAt(factor: number, clientX: number, clientY: number, from: View = view) {
		if (!svg) return;
		const [x, y] = screenToBoard(from, svg.getBoundingClientRect(), clientX, clientY);
		view = zoomView(from, full, factor, x, y);
	}

	function zoomMiddle(factor: number) {
		if (!svg) return;
		const r = svg.getBoundingClientRect();
		zoomAt(factor, r.left + r.width / 2, r.top + r.height / 2);
	}

	// The wheel listener must not be "passive", so it can stop the page from scrolling.
	$effect(() => {
		if (!svg) return;
		const el = svg;
		const onWheel = (event: WheelEvent) => {
			event.preventDefault();
			zoomAt(event.deltaY > 0 ? 1.2 : 1 / 1.2, event.clientX, event.clientY);
		};
		el.addEventListener('wheel', onWheel, { passive: false });
		return () => el.removeEventListener('wheel', onWheel);
	});

	const countryCode = (target: EventTarget | null) =>
		(target as Element | null)?.closest?.('[data-code]')?.getAttribute('data-code') ?? null;
	const lensBox = (target: EventTarget | null) =>
		(target as Element | null)?.closest?.('[data-box]')?.getAttribute('data-box') ?? null;

	function onPointerDown(event: PointerEvent) {
		svg?.setPointerCapture(event.pointerId);
		points.set(event.pointerId, [event.clientX, event.clientY]);
		moved = false;
		start = { x: event.clientX, y: event.clientY, view, target: event.target };
		if (points.size === 2) {
			const [a, b] = [...points.values()];
			pinch = { distance: Math.hypot(a[0] - b[0], a[1] - b[1]), view };
		}
	}

	function onPointerMove(event: PointerEvent) {
		// Tooltip only while no finger or button is down.
		if (points.size === 0) {
			const code = countryCode(event.target);
			if (lensBox(event.target)) showTip('Zoom in on these islands', event);
			else if (code) {
				const owner = ownerNames[code];
				showTip(`${nameByCode.get(code) ?? code}${owner ? ` · ${owner}` : ''}`, event);
			} else tip = null;
		}

		if (!points.has(event.pointerId) || !start || !svg) return;
		points.set(event.pointerId, [event.clientX, event.clientY]);

		// Two fingers: pinch to zoom around the point between them.
		if (points.size === 2 && pinch) {
			const [a, b] = [...points.values()];
			const distance = Math.hypot(a[0] - b[0], a[1] - b[1]);
			zoomAt(pinch.distance / distance, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, pinch.view);
			moved = true;
			return;
		}

		const dx = event.clientX - start.x;
		const dy = event.clientY - start.y;
		// Moving more than 5 pixels makes it a drag, not a click.
		if (Math.hypot(dx, dy) > 5) moved = true;
		if (moved) {
			dragging = true;
			tip = null;
			const r = svg.getBoundingClientRect();
			view = panView(start.view, full, dx, dy, r.width, r.height);
		}
	}

	function onPointerEnd(event: PointerEvent) {
		points.delete(event.pointerId);
		if (points.size < 2) pinch = null;
		dragging = false;
		if (moved || event.type !== 'pointerup' || !start) return;

		// A click (no drag): a country is picked, a circle zooms into its gold box.
		const code = countryCode(start.target);
		if (code && (!selectableSet || selectableSet.has(code))) onpick?.(code);
		const box = lensBox(start.target);
		if (box) {
			const [x0, y0, x1, y1] = box.split(' ').map(Number);
			view = fitView(full, [x0, y0, x1, y1], 1.25);
		}
	}

	// ---------- Search ----------
	let query = $state('');
	let flashing = $state<string | null>(null);

	function findCountry() {
		const country = byName.get(query);
		if (!country || !svg) return;
		const el = svg.querySelector<SVGPathElement>(`[data-code="${country.code}"]`);
		if (!el) return;
		const b = el.getBBox();
		view = fitView(full, [b.x, b.y, b.x + b.width, b.y + b.height], 1.8, full[2] / 12);
		// Flash it yellow three times. (Reset first, so searching again flashes again.)
		flashing = null;
		requestAnimationFrame(() => (flashing = country.code));
	}

	const reset = () => (view = clampView([...full], full));

	// ---------- Badges (e.g. Fortress) ----------
	// Placed at the middle of the country's outline, measured once the map is drawn.
	let centres = $state<Record<string, [number, number]>>({});
	$effect(() => {
		if (!svg || !board) return;
		const missing = Object.keys(badges).filter((code) => !(code in centres));
		if (missing.length === 0) return;
		const found: Record<string, [number, number]> = {};
		for (const code of missing) {
			const el = svg.querySelector<SVGPathElement>(`[data-code="${code}"]`);
			if (!el) continue;
			const b = el.getBBox();
			found[code] = [b.x + b.width / 2, b.y + b.height / 2];
		}
		centres = { ...centres, ...found };
	});
	/** Badge size in board units: readable at the whole-map view, smaller when zoomed in. */
	const badgeSize = $derived(Math.max(view[2] / 40, full[2] / 300));
</script>

<!-- Search sits above the map (as in the preview), so nothing covers the board. -->
<div class="search">
	<input
		type="search"
		list="board-country-names"
		placeholder="Find a country"
		aria-label="Find a country"
		bind:value={query}
		onchange={findCountry}
		disabled={!board}
	/>
	<datalist id="board-country-names">
		{#each names as name (name)}
			<option value={name}></option>
		{/each}
	</datalist>
</div>

<div class="frame" bind:this={frame} style:--ratio={board ? board.view[2] / board.view[3] : 2}>
	{#if board}
		<svg
			bind:this={svg}
			class:dragging
			viewBox={view.join(' ')}
			role="img"
			aria-label="World map game board"
			onpointerdown={onPointerDown}
			onpointermove={onPointerMove}
			onpointerup={onPointerEnd}
			onpointercancel={onPointerEnd}
			onpointerleave={() => points.size === 0 && (tip = null)}
		>
			<rect width={board.W} height={board.H} fill="#00A8FF" />
			<!-- Sea routes: lines, not shapes. vector-effect keeps every line the same
			     thickness on screen at any zoom. -->
			<path
				d={board.sea}
				fill="none"
				stroke="#000"
				stroke-width="2"
				stroke-linejoin="round"
				stroke-linecap="round"
				vector-effect="non-scaling-stroke"
				pointer-events="none"
			/>
			{#each board.frames as d, i (i)}
				<path
					{d}
					fill="#B89D33"
					fill-rule="evenodd"
					stroke="#000"
					stroke-width="1.6"
					stroke-linejoin="round"
					vector-effect="non-scaling-stroke"
					pointer-events="none"
				/>
			{/each}
			<path d={board.deco} fill="#000" pointer-events="none" />
			<path
				d={board.decoL}
				fill="none"
				stroke="#000"
				stroke-width="2"
				stroke-linejoin="round"
				stroke-linecap="round"
				vector-effect="non-scaling-stroke"
				pointer-events="none"
			/>
			{#each board.lenses as lens, i (i)}
				<path class="lens" data-box={lens.box.join(' ')} d={lens.d} fill="#fff" fill-opacity="0" stroke="none" />
			{/each}
			{#each board.countries as country (country.code)}
				<path
					class="country"
					class:flash={flashing === country.code}
					class:pickable={!selectableSet || selectableSet.has(country.code)}
					data-code={country.code}
					d={country.d}
					style:fill={owners[country.code] ?? '#fff'}
					fill-rule="evenodd"
					stroke="#000"
					stroke-width="1.6"
					stroke-linejoin="round"
					vector-effect="non-scaling-stroke"
				/>
			{/each}
			<!-- The countries you may pick: a yellow tint on top, so borders stay the same. -->
			{#if selectableSet}
				<g class="selectable" pointer-events="none">
					{#each board.countries as country (country.code)}
						{#if selectableSet.has(country.code)}
							<path d={country.d} fill-rule="evenodd" />
						{/if}
					{/each}
				</g>
			{/if}
			<!-- Attacks: the country under attack in red, the attacker's countries next to it dashed. -->
			{#if Object.keys(highlights).length > 0}
				<g class="highlights" pointer-events="none">
					{#each board.countries as country (country.code)}
						{#if highlights[country.code]}
							<path class={highlights[country.code]} d={country.d} fill-rule="evenodd" vector-effect="non-scaling-stroke" />
						{/if}
					{/each}
				</g>
			{/if}
			{#each Object.entries(badges) as [code, badge] (code)}
				{#if centres[code]}
					{@const [x, y] = centres[code]}
					<g class="badge" transform="translate({x} {y})" pointer-events="none" role="img" aria-label={badge.label}>
						<title>{badge.label}</title>
						<rect x={-badgeSize * 1.1} y={-badgeSize * 0.6} width={badgeSize * 2.2} height={badgeSize * 1.2} rx={badgeSize * 0.35} />
						<text x={-badgeSize * 0.5} y="0" font-size={badgeSize * 0.8}>{badge.icon}</text>
						<text x={badgeSize * 0.5} y="0" font-size={badgeSize * 0.8}>{badge.text}</text>
					</g>
				{/if}
			{/each}
		</svg>

		<div class="zoom">
			<button type="button" aria-label="Zoom in" onclick={() => zoomMiddle(1 / 1.5)}>+</button>
			<button type="button" aria-label="Zoom out" onclick={() => zoomMiddle(1.5)}>−</button>
			<button type="button" aria-label="Show whole map" onclick={reset}>⤢</button>
		</div>

		{#if tip}
			<div class="tip" style:left="{tip.x}px" style:top="{tip.y}px">{tip.text}</div>
		{/if}
	{:else}
		<div class="loading" role="status">
			{failed ? 'The board could not load. Reload the page to try again.' : 'Loading the board…'}
		</div>
	{/if}
</div>

<style>
	.frame {
		position: relative;
		border-radius: 18px;
		overflow: hidden;
		background: var(--color-sea);
		border: 6px solid #fff;
		/* The board handles touch itself (pan and pinch), not the browser. */
		touch-action: none;
		aspect-ratio: var(--ratio, 2);
		user-select: none;
		-webkit-user-select: none;
	}

	svg {
		display: block;
		width: 100%;
		height: 100%;
		cursor: grab;
	}
	svg.dragging {
		cursor: grabbing;
	}

	.country {
		transition: fill 0.15s;
	}
	.country:hover {
		filter: brightness(0.88);
	}
	.country.pickable {
		cursor: pointer;
	}
	svg.dragging .country {
		cursor: grabbing;
	}

	.lens {
		cursor: zoom-in;
	}

	.flash {
		animation: flash 0.9s 3;
	}
	@keyframes flash {
		50% {
			fill: #ffe600;
		}
	}

	.selectable path {
		fill: #ffe600;
		fill-opacity: 0.45;
		animation: pulse 1.6s ease-in-out infinite;
	}
	@keyframes pulse {
		50% {
			fill-opacity: 0.2;
		}
	}

	.highlights path {
		fill: none;
		stroke-linejoin: round;
	}
	.highlights .target {
		fill: #d9153b;
		fill-opacity: 0.35;
		stroke: #d9153b;
		stroke-width: 5;
		animation: target 1s ease-in-out infinite;
	}
	.highlights .ally {
		stroke: #b89d33;
		stroke-width: 3;
		stroke-dasharray: 6 4;
	}
	.highlights .attacker {
		stroke: #000;
		stroke-width: 4;
		stroke-dasharray: 8 5;
	}
	@keyframes target {
		50% {
			fill-opacity: 0.12;
		}
	}
	.badge rect {
		fill: #fff;
		stroke: #000;
		stroke-width: 1.5;
		vector-effect: non-scaling-stroke;
	}
	.badge text {
		font-family: var(--font-ui, sans-serif);
		font-weight: 700;
		fill: #000;
		text-anchor: middle;
		dominant-baseline: central;
	}
	.zoom {
		position: absolute;
		right: 12px;
		top: 12px;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.zoom button {
		width: 44px;
		height: 44px;
		border-radius: 12px;
		border: 2px solid #000;
		background: #fff;
		color: #000;
		font-size: 22px;
		font-weight: 700;
		cursor: pointer;
	}

	.search {
		display: flex;
		justify-content: flex-end;
		margin-bottom: 10px;
	}
	.search input {
		height: 44px;
		width: min(220px, 100%);
		border-radius: 22px;
		border: 0;
		padding: 0 16px;
		color: #111;
		background: #fff;
		font-size: 16px;
	}

	.zoom button:focus-visible,
	.search input:focus-visible {
		outline: 3px solid #fff;
		outline-offset: 2px;
	}

	.tip {
		position: absolute;
		pointer-events: none;
		background: #111;
		color: #fff;
		padding: 4px 10px;
		border-radius: 10px;
		font-size: 15px;
		white-space: nowrap;
		transform: translate(-50%, -130%);
	}

	.loading {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		color: #003a5c;
		font-size: 20px;
	}

	@media (prefers-reduced-motion: reduce) {
		.country {
			transition: none;
		}
		.flash,
		.selectable path,
		.highlights .target {
			animation: none;
		}
	}
</style>
