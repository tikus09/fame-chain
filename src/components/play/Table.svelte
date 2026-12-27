<script lang="ts">
	// The game table, laid out like public/assets/mockups/table-naming-turn.png:
	// seats around the board, the deck at the bottom. Used by the hot-seat game
	// (HotSeat.svelte, rules run in the browser) and online rooms (RoomGame.svelte,
	// rules run on the server). It only shows the state and reports what the
	// player clicks; the page around it decides what happens.
	import type { Snippet } from 'svelte';
	import Board from '../Board.svelte';
	import Seat from './Seat.svelte';
	import WildcardHand from './WildcardHand.svelte';
	import Shop from './Shop.svelte';
	import BoxedIn from './BoxedIn.svelte';
	import Duel from './Duel.svelte';
	import { DEFENCE_NAMES, SHOP_INFO } from './shop-info';
	import { CATEGORIES, CATEGORY_HINTS, CATEGORY_NAMES, CONFIG, CONTINENT_NAMES, WILDCARD_NAMES, type Category, type WildcardId } from '../../../shared/config';
	import {
		actingPlayerId,
		allyOf,
		alliedChain,
		empireScore,
		endAllianceProblem,
		tagInProblem,
		nextPlayerId,
		wildcardTargets,
		attackProblem,
		attackTargets,
		attackCost,
		attacksAllowed,
		duelSecondsFor,
		freeAttackAllowed,
		type AnswerCategory,
		type WildcardChoices,
		answerSecondsLeft,
		canPlayWildcard,
		claimableCountries,
		clockLeft,
		countriesOf,
		currentPlayerId,
		getPlayer,
		largestChain,
		fameOn,
		fameIncome,
		isBoxedIn,
		type Offer,
		type ShopItemId,
		type GameEventView,
		type GameView,
		type MapData,
	} from '../../../shared/engine';

	interface Props {
		/** The game as this screen may see it (other players' wildcards hidden, rulebook 2.6). */
		game: GameView;
		map: MapData;
		/** Country code → name. */
		countryNames: Record<string, string>;
		/** The current time in ms (online: the server's clock). */
		now: number;
		/** The engine player id of whoever is looking, or null on the hot-seat screen (everyone). */
		me?: string | null;
		/** Online rooms: engine player id → connected. Leave out for hot-seat. */
		online?: Record<string, boolean>;
		/** The last error to show (e.g. a name that's already been used). */
		message?: string | null;
		/** A line to show first in the turn feed (e.g. how the last vote went). */
		notice?: string | null;
		ondraw: () => void;
		onpick: (code: string) => void;
		onname: (person: string) => void;
		/** Play a wildcard (section 6) for a player, with what it targets (Fortress, Revolution, Swap, Sabotage). */
		onplay: (playerId: string, wildcard: WildcardId, choices?: WildcardChoices) => void;
		/** Spy: put the cards back in this order. */
		onarrange: (order: number[]) => void;
		/** KnowItAll: the category chosen. */
		oncategory: (category: Category) => void;
		/** 9.6: buy something in the shop (the turn player). */
		onbuy: (playerId: string, item: ShopItemId, country?: string) => void;
		/** 7, 9.4: the turn player attacks a country with Fame (or 9.7's free attack). */
		onattack: (country: string, free: boolean) => void;
		/** 9.3 Scouts: the attacker picks the duel's category. */
		onscout: (category: Category) => void;
		/** Duel: the player whose go it is gives up. */
		ongiveup: (playerId: string) => void;
		/** After attacking: end the turn. */
		onendturn: () => void;
		/** 4.8: the boxed-in turn player offers a neighbour Fame for a Passage or Buy-out. */
		onoffer: (offer: Offer) => void;
		/** 4.8: the neighbour (playerId) accepts or refuses. */
		onrespond: (playerId: string, accept: boolean) => void;
		/** 8.1: the player offered an alliance (playerId) accepts or refuses. */
		onally: (playerId: string, accept: boolean) => void;
		/** 8.4: the turn player ends their alliance. */
		onendalliance: () => void;
		/** 8.2: playerId tags in for their ally in the duel. */
		ontagin: (playerId: string) => void;
		/** 7.6 Blitz: the attacker switches category. */
		onblitzcat: (category: Category) => void;
		/**
		 * During the Back-Up or Shield pause: the players this screen can play Back-Up
		 * or Shield for (online: you, if you hold it and may play it).
		 */
		anytimePlayers?: string[];
		/** Open Season online: everyone's search for a name, shown in the race panel. */
		race?: Snippet;
		/** What to show while an answer is checked: Accept / Reject, or the vote. */
		/** Replaces the name box while naming (online: search Wikipedia and pick the person). */
		name?: Snippet;
		check: Snippet;
		/** Buttons in the top bar (Quit, Leave…). */
		actions?: Snippet;
		/** Buttons in the game-over dialog. */
		over: Snippet;
	}
	let {
		game,
		map,
		countryNames,
		now,
		me = null,
		online,
		message = null,
		notice = null,
		ondraw,
		onpick,
		onname,
		onplay,
		oncategory,
		onarrange,
		onbuy,
		onoffer,
		onrespond,
		onally,
		onendalliance,
		ontagin,
		onblitzcat,
		onattack,
		onscout,
		ongiveup,
		onendturn,
		anytimePlayers = [],
		race,
		name,
		check,
		actions,
		over,
	}: Props = $props();

	// ---------- Derived view of the state ----------
	const current = $derived(getPlayer(game, currentPlayerId(game)));
	const step = $derived(game.step);
	/** Who is answering: the turn player, or someone trying Back-Up (6.4). */
	const actor = $derived(getPlayer(game, actingPlayerId(game)));
	/** What the answer is for: a normal claim, a Back-Up try, Revolution, Swap or Open Season. */
	const purpose = $derived(step.name === 'name' || step.name === 'check' ? (step.purpose ?? (step.actor ? 'backup' : 'claim')) : null);
	const backUpTry = $derived(purpose === 'backup');
	const catName = (c: AnswerCategory) => (c === 'any' ? 'Any category' : CATEGORY_NAMES[c]);
	const catHint = (c: AnswerCategory) =>
		c === 'any' ? 'Anyone famous: an athlete, a historical figure or scientist, a celebrity or a fictional character' : CATEGORY_HINTS[c];
	/** This turn was set by Sabotage (6.4): who chose it. */
	const sabotage = $derived.by(() => {
		const i = game.log.findLastIndex((e) => e.type === 'turn');
		const e = game.log.slice(i + 1).find((e) => e.type === 'sabotaged');
		return e?.type === 'sabotaged' && step.name !== 'draw' ? e : null;
	});
	/** Can this screen act now? (Naming and the check belong to whoever is answering.) */
	const canAct = $derived(me === null || me === (step.name === 'name' || step.name === 'check' ? actor.id : current.id));

	// Your wildcards: the hand this screen may see (online: yours; hot-seat: whoever is playing).
	const handOwner = $derived(game.players.find((p) => p.hand !== null && p.hand.length > 0) ?? null);
	const whyNot = (playerId: string) => (card: WildcardId) => canPlayWildcard(game, playerId, card, map, now);
	const effects = $derived(game.turnEffects);
	const backUpLeft = $derived(step.name === 'backup' ? Math.max(0, Math.ceil((step.deadline - now) / 1000)) : 0);
	const choosable = $derived(CATEGORIES.filter((c) => c !== 'friends-family' || game.settings.friendsFamily));
	const country = (code: string) => countryNames[code] ?? code;
	const nameOf = (id: string) => getPlayer(game, id).name;

	// ---------- Playing a card that targets something (Fortress, Revolution, Swap, Sabotage) ----------
	// The player picks on the board (and, for Sabotage, a category) before the card is played.
	type Targeting = { player: string; wildcard: WildcardId; country?: string; give?: string };
	const TARGETED: readonly WildcardId[] = ['fortress', 'revolution', 'swap', 'sabotage', 'embargo', 'attack', 'navy', 'alliance', 'betrayal'];
	let targeting = $state<Targeting | null>(null);
	const targets = $derived(targeting ? wildcardTargets(game, targeting.player, targeting.wildcard, map) : null);
	const targetStage = $derived(
		!targeting
			? null
			: targeting.wildcard === 'embargo' || targeting.wildcard === 'alliance'
				? 'player'
				: !targeting.country
				? 'country'
				: targeting.wildcard === 'swap' && !targeting.give
					? 'give'
					: targeting.wildcard === 'sabotage'
						? 'category'
						: null,
	);
	function playCard(playerId: string, card: WildcardId) {
		if (TARGETED.includes(card)) targeting = { player: playerId, wildcard: card };
		else onplay(playerId, card);
	}
	function finishTargeting(t: Targeting, category?: Category) {
		targeting = null;
		onplay(t.player, t.wildcard, { country: t.country, give: t.give, category });
	}
	function targetPick(code: string) {
		if (!targeting) return;
		const t: Targeting = targetStage === 'give' ? { ...targeting, give: code } : { ...targeting, country: code };
		const done = t.wildcard === 'fortress' || t.wildcard === 'revolution' || t.wildcard === 'attack' || t.wildcard === 'navy' || t.wildcard === 'betrayal' || (t.wildcard === 'swap' && t.give);
		if (done) finishTargeting(t);
		else targeting = t;
	}
	$effect(() => {
		if (step.name !== 'draw') targeting = null;
	});
	const targetPrompt = $derived.by(() => {
		if (!targeting) return '';
		if (targetStage === 'player')
			return targeting.wildcard === 'alliance'
				? 'Offer an alliance to a player who isn’t in one. They can accept or refuse; the card is used up either way.'
				: 'Pick a player: they get no Fame at the start of their next turn.';
		if (targetStage === 'give') return `Now pick one of your countries to give in exchange for ${country(targeting.country!)}.`;
		if (targetStage === 'category') return `Choose the category for ${nameOf(nextPlayerId(game))}’s turn (${country(targeting.country!)}).`;
		switch (targeting.wildcard) {
			case 'fortress':
				return `Pick one of your countries to protect for ${CONFIG.fortressRounds} rounds.`;
			case 'revolution':
				return 'Pick a country another player owns.';
			case 'attack':
				return 'Pick a country to attack: another player’s, next to yours. The duel starts after a short pause.';
			case 'navy':
				return 'Pick a country to attack: any country another player owns. The duel starts after a short pause.';
			case 'betrayal':
				return `Pick one of ${nameOf(allyOf(game, targeting.player) ?? '')}’s countries. Your alliance ends and you duel for it (+${CONFIG.betrayalExtraSeconds} s per answer).`;
			case 'swap':
				return 'Pick the country you want (one another player owns).';
			default:
				return `Pick the country for ${nameOf(nextPlayerId(game))}’s turn (one they could pick).`;
		}
	});

	// ---------- Spy: put the cards back in any order ----------
	let spyOrder = $state<number[]>([]);
	$effect(() => {
		if (step.name !== 'spy') spyOrder = [];
	});
	const spyCards = $derived(step.name === 'spy' ? step.cards : []);
	const cardArt = (card: (typeof spyCards)[number]) =>
		card.kind === 'category' ? `/assets/cards/card-${card.category}.svg` : `/assets/cards/wildcards/wild-${card.wildcard}.svg`;
	const cardName = (card: (typeof spyCards)[number]) =>
		card.kind === 'category' ? CATEGORY_NAMES[card.category] : `Wildcard: ${WILDCARD_NAMES[card.wildcard]}`;

	// ---------- Pauses and races ----------
	const secondsTo = (deadline: number) => Math.max(0, Math.ceil((deadline - now) / 1000));
	const badges = $derived.by(() => {
		const out: Record<string, { icon: string; text: string; label: string }> = {};
		// 9.5 defences: 🧱 Wall, 🛡️ Fort, 🏯 Castle
		for (const [code, level] of Object.entries(game.defences ?? {})) {
			const d = (['wall', 'fort', 'castle'] as const)[level - 1];
			out[code] = { icon: SHOP_INFO[d].icon, text: String(level), label: `${DEFENCE_NAMES[level]} on ${country(code)}: ${level} ${level === 1 ? 'skip' : 'skips'} in a duel` };
		}
		for (const [code, f] of Object.entries(game.fortresses ?? {})) {
			const label = `Fortress: ${country(code)} is protected for ${f.roundsLeft} more ${f.roundsLeft === 1 ? 'round' : 'rounds'}`;
			out[code] = out[code] ? { icon: '🏰' + out[code].icon, text: `${f.roundsLeft}`, label: `${label}. ${out[code].label}` } : { icon: '🏰', text: String(f.roundsLeft), label };
		}
		if (game.attack) out[game.attack.country] = { icon: '⚔️', text: '', label: `${nameOf(game.attack.attacker)} attacks ${country(game.attack.country)}` };
		return out;
	});
	/** 7: everyone sees the attack: the country under attack, and the attacker's countries next to it. */
	const highlights = $derived.by(() => {
		const a = game.attack;
		// 8: allied countries are outlined (dashed gold), so alliances show on the map.
		const out: Record<string, 'target' | 'attacker' | 'ally'> = {};
		for (const [code, id] of Object.entries(game.owners)) if (allyOf(game, id)) out[code] = 'ally';
		if (!a) return out;
		out[a.country] = 'target';
		for (const n of map.neighbours[a.country] ?? []) if (game.owners[n] === a.attacker) out[n] = 'attacker';
		return out;
	});

	/** Section 9: Fame, the shop and attacks with Fame (Slow-paced and Infinite). */
	const withFame = $derived(fameOn(game.settings));

	// ---------- Attacking with Fame (9.4) or 9.7's free attack ----------
	let attacking = $state<null | 'fame' | 'free'>(null);
	$effect(() => {
		if (step.name !== 'draw') attacking = null;
	});
	const attackWhy = $derived(withFame ? attackProblem(game, current.id, map, 'fame') : 'Attacks with Fame are only in Slow-paced and Infinite.');
	const freeAttack = $derived(step.name === 'draw' && freeAttackAllowed(game, current.id, map) && attackProblem(game, current.id, map, 'free') === null);
	const attackChoices = $derived(attacking ? attackTargets(game, current.id, map, attacking) : []);
	/** After an attack this turn (Blitzkrieg may allow another): no claim. */
	const attackedThisTurn = $derived((effects.attacks ?? 0) > 0);

	const owners = $derived(Object.fromEntries(Object.entries(game.owners).map(([code, id]) => [code, getPlayer(game, id).colour])));
	const ownerNames = $derived(
		Object.fromEntries(
			Object.entries(game.owners).map(([code, id]) => {
				const ally = allyOf(game, id);
				return [code, ally ? `${nameOf(id)} (🤝 allied with ${nameOf(ally)})` : nameOf(id)];
			}),
		),
	);
	const claimable = $derived(step.name === 'pick' ? claimableCountries(game, current.id, map) : []);
	// Only the player picking sees the glowing choices; everyone sees the country being named.
	const selectable = $derived(
		attacking
			? attackChoices
			: targetStage === 'country'
			? (targets?.countries ?? [])
			: targetStage === 'give'
				? (targets?.give ?? [])
				: targetStage === 'category'
					? [targeting!.country!]
					: step.name === 'shield' || step.name === 'race'
						? [step.country]
						: step.name === 'pick'
			? canAct
				? claimable
				: []
			: step.name === 'name' || step.name === 'check' || step.name === 'backup'
				? [step.country]
				: [],
	);
	const firstCountry = $derived(countriesOf(game, current.id).length === 0);

	const stats = $derived(
		Object.fromEntries(
			game.players.map((p) => {
				const owned = countriesOf(game, p.id);
				return [p.id, { countries: owned.length, chain: largestChain(owned, map), score: empireScore(owned) }];
			}),
		),
	);

	// Seats around the board, like the mockup: 1 and 2 on the left, 3 on top, 4 and 5 on the right.
	const layout = $derived.by(() => {
		const ps = game.players;
		if (ps.length === 2) return { left: [ps[0]], top: [], right: [ps[1]] };
		if (ps.length === 3) return { left: [ps[0]], top: [ps[1]], right: [ps[2]] };
		if (ps.length === 4) return { left: [ps[0], ps[1]], top: [], right: [ps[2], ps[3]] };
		return { left: [ps[0], ps[1]], top: [ps[2]], right: [ps[3], ps[4]] };
	});

	// The last card drawn this turn, shown face up next to the deck.
	const lastDraw = $derived(game.log.findLast((e) => e.type === 'drew') as Extract<GameEventView, { type: 'drew' }> | undefined);
	const shownCard = $derived.by(() => {
		if ((step.name === 'name' || step.name === 'check') && step.category === 'any') {
			const w = purpose === 'race' ? 'open-season' : 'revolution';
			return { src: `/assets/cards/wildcards/wild-${w}.svg`, alt: `Wildcard: ${WILDCARD_NAMES[w]}` };
		}
		if (step.name === 'pick' || step.name === 'name' || step.name === 'check') {
			const c = step.category as Category;
			return { src: cardSrc(c), alt: CATEGORY_NAMES[c] };
		}
		if (step.name === 'shield') {
			const via = game.attack?.via;
			const w = step.action === 'attack' && (via === 'navy' || via === 'betrayal') ? via : step.action;
			return { src: `/assets/cards/wildcards/wild-${w}.svg`, alt: `Wildcard: ${WILDCARD_NAMES[w]}` };
		}
		if (step.name === 'race') return { src: '/assets/cards/wildcards/wild-open-season.svg', alt: 'Wildcard: Open Season' };
		return null;
	});
	function cardSrc(category: Category) {
		return `/assets/cards/card-${category}.svg`;
	}

	// What happened on the previous turn(s), newest first, in plain words.
	function describe(e: GameEventView): string | null {
		switch (e.type) {
			case 'claimed':
				return `${nameOf(e.player)} claimed ${country(e.country)} with ${e.person} (${catName(e.category)}).`;
			case 'failed':
				return e.reason === 'passed'
					? `${nameOf(e.player)} gave up on ${country(e.country)}.`
					: e.reason === 'time'
					? `${nameOf(e.player)} ran out of time on ${country(e.country)}. It’s still free.`
					: `${e.person} was rejected for ${country(e.country)}. ${country(e.country)} is still free.`;
			case 'drew':
				return e.card.kind === 'wildcard'
					? e.card.wildcard
						? `${nameOf(e.player)} drew a wildcard: ${WILDCARD_NAMES[e.card.wildcard]}. It goes to their hand.`
						: `${nameOf(e.player)} drew a wildcard. It goes to their hand (secret).`
					: null;
			case 'boxed-in':
				return `${nameOf(e.player)} is boxed in: no free country next to their empire.`;
			case 'passed':
				return `${nameOf(e.player)} was away, so their turn passed.`;
			case 'played':
				switch (e.wildcard) {
					case 'shield':
					case 'attack':
					case 'navy':
					case 'betrayal':
						return null; // the "shielded" / "attack" / "alliance-ended" lines say it
					case 'alliance':
						return `🤝 ${nameOf(e.player)} offers ${nameOf(e.target ?? '')} an alliance.`;
					case 'revolution':
						return `${nameOf(e.player)} played Revolution on ${country(e.country ?? '')}.`;
					case 'swap':
						return `${nameOf(e.player)} played Swap: ${country(e.country ?? '')} for their ${country(e.give ?? '')}.`;
					case 'fortress':
						return `${nameOf(e.player)} played Fortress on ${country(e.country ?? '')} (${CONFIG.fortressRounds} rounds).`;
					case 'sabotage':
						return `${nameOf(e.player)} played Sabotage on ${nameOf(e.target ?? '')}: ${e.category ? CATEGORY_NAMES[e.category] : ''} from ${country(e.country ?? '')}.`;
					case 'spy':
						return `${nameOf(e.player)} played Spy and looked at the next ${CONFIG.spyCards} cards.`;
					case 'reverse':
						return `${nameOf(e.player)} played Reverse: turn order changes direction.`;
					case 'jackpot':
						return `${nameOf(e.player)} played Jackpot: +${CONFIG.jackpotFame} Fame.`;
					case 'embargo':
						return `${nameOf(e.player)} played Embargo on ${nameOf(e.target ?? '')}: no Fame for them next turn.`;
					default:
						return `${nameOf(e.player)} played ${WILDCARD_NAMES[e.wildcard]}.`;
				}
			case 'shielded':
				return `${nameOf(e.player)} played Shield: the ${e.action === 'revolution' ? 'Revolution' : e.action === 'swap' ? 'Swap' : 'attack'} on ${country(e.country)} is cancelled.`;
			case 'attack':
				return `⚔️ ${nameOf(e.player)} attacks ${nameOf(e.defender)}’s ${country(e.country)}${
					e.via === 'fame' ? ` (⭐ ${e.cost})` : e.via === 'free' ? ' (free attack)' : ` with the ${WILDCARD_NAMES[e.via]} card${e.cost ? ` (⭐ ${e.cost} for the Castle)` : ''}`
				}.`;
			case 'duel-category':
				return `Duel for ${country(e.country)}: ${CATEGORY_NAMES[e.category]}${e.scouted ? ' (Scouts)' : ''}.`;
			case 'alliance':
				return e.accepted
					? `🤝 ${nameOf(e.to)} accepted: ${nameOf(e.player)} and ${nameOf(e.to)} are allies.`
					: `${nameOf(e.to)} ${e.timedOut ? 'didn’t answer' : 'refused'} ${nameOf(e.player)}’s alliance offer.`;
			case 'alliance-ended':
				return e.betrayal
					? `🗡️ Betrayal! ${nameOf(e.player)} ends the alliance with ${nameOf(e.other)} and attacks.`
					: `${nameOf(e.player)} ended the alliance with ${nameOf(e.other)}.`;
			case 'tagged':
				return `🤝 ${nameOf(e.player)} tags in for ${nameOf(e.for)}.`;
			case 'blitz-start':
				return `⚡ Blitz on ${country(e.country)}: ${nameOf(e.player)} has ${e.seconds} s for ${CONFIG.blitzCategories.length} names.`;
			case 'blitz-named':
				return `⚡ ${e.person} (${CATEGORY_NAMES[e.category]})${e.by ? `, named by ${nameOf(e.by)}` : ''}.`;
			case 'blitz-miss':
				return `⚡ ${e.person ?? 'That answer'} didn’t count for ${CATEGORY_NAMES[e.category]}: try another.`;
			case 'duel-skip':
				return `${nameOf(e.player)} used a skip in the duel for ${country(e.country)}.`;
			case 'attack-result': {
				const how =
					e.reason === 'time' ? ` ran out of time` : e.reason === 'passed' ? ` gave up` : `’s answer${e.person ? ` “${e.person}”` : ''} was rejected`;
				if (e.blitz && e.winner === e.player) return `⚡ ${nameOf(e.player)} won the Blitz and conquered ${country(e.country)} from ${nameOf(e.defender)}.${e.defences ? ` It keeps a ${DEFENCE_NAMES[e.defences]}.` : ''}`;
				if (e.blitz) return `🛡️ ${nameOf(e.defender)} held ${country(e.country)}: ${nameOf(e.player)}${how} in the Blitz.${e.reparations ? ` Reparations: ⭐ ${e.reparations}.` : ''}`;
				return e.winner === e.player
					? `⚔️ ${nameOf(e.player)} conquered ${country(e.country)} from ${nameOf(e.defender)}: ${nameOf(e.loser)}${how}.${e.defences ? ` It keeps a ${DEFENCE_NAMES[e.defences]}.` : ''}`
					: `🛡️ ${nameOf(e.defender)} held ${country(e.country)}: ${nameOf(e.loser)}${how}.${e.reparations ? ` Reparations: ⭐ ${e.reparations}.` : ''}`;
			}
			case 'defended':
				return `${nameOf(e.player)} kept ${country(e.country)} with ${e.person}.`;
			case 'revolted':
				return `${nameOf(e.player)} couldn’t defend ${country(e.country)}: it’s free.`;
			case 'swapped':
				return `${nameOf(e.player)} swapped with ${nameOf(e.other)} (${e.person}): got ${country(e.got)}, gave ${country(e.gave)}.`;
			case 'sabotaged':
				return `Sabotage: ${nameOf(e.player)} must name ${CATEGORY_NAMES[e.category]} from ${country(e.country)}.`;
			case 'race-over':
				return `Nobody won ${country(e.country)} in Open Season. It’s still free.`;
			case 'chose':
				return `${nameOf(e.player)} chose ${CATEGORY_NAMES[e.category]} (KnowItAll).`;
			case 'time-up':
				return 'Time’s up! This is the last turn.';
			case 'fame':
				return e.embargoed ? `${nameOf(e.player)} gets no Fame this turn (Embargo).` : `${nameOf(e.player)} collects ⭐ ${e.amount} Fame.`;
			case 'bought':
				switch (e.item) {
					case 'wildcard':
						return `${nameOf(e.player)} bought a wildcard (⭐ ${e.cost})${e.wildcard ? `: ${WILDCARD_NAMES[e.wildcard]}` : ''}.`;
					case 're-roll':
						return `${nameOf(e.player)} re-rolled (⭐ ${e.cost}): ${e.category ? CATEGORY_NAMES[e.category] : 'a new category'}.`;
					case 'extra-time':
						return `${nameOf(e.player)} bought ${CONFIG.extraTimeSeconds} s extra time (⭐ ${e.cost}).`;
					case 'wall':
					case 'fort':
					case 'castle':
						return `${nameOf(e.player)} built a ${SHOP_INFO[e.item].name} on ${country(e.country ?? '')} (⭐ ${e.cost}).`;
					case 'reinforcements':
						return `${nameOf(e.player)} sent Reinforcements to ${country(e.country ?? '')} (⭐ ${e.cost}): 1 extra skip.`;
					default:
						return `${nameOf(e.player)} bought ${SHOP_INFO[e.item].name} (⭐ ${e.cost}).`;
				}
			case 'offered':
				return e.kind === 'passage'
					? `${nameOf(e.player)} offers ${nameOf(e.to)} ⭐ ${e.fame} for a Passage.`
					: `${nameOf(e.player)} offers ${nameOf(e.to)} ⭐ ${e.fame} for ${country(e.country ?? '')}.`;
			case 'deal':
				if (!e.accepted) return `${nameOf(e.to)} ${e.timedOut ? 'didn’t answer' : 'refused'} ${nameOf(e.player)}’s ${e.kind === 'passage' ? 'Passage' : 'Buy-out'} offer.`;
				return e.kind === 'passage'
					? `${nameOf(e.to)} accepted ⭐ ${e.fame}: ${nameOf(e.player)} may cross their countries (Passage).`
					: `${nameOf(e.to)} sold ${country(e.country ?? '')} to ${nameOf(e.player)} for ⭐ ${e.fame}.`;
			default:
				return null;
		}
	}
	const feed = $derived(
		[
			...game.log
				.map(describe)
				.filter((t): t is string => t !== null)
				.slice(-4)
				.reverse(),
		].slice(0, notice ? 3 : 4),
	);

	// ---------- Actions ----------
	let person = $state('');

	const doDraw = () => canAct && step.name === 'draw' && ondraw();
	function doPick(code: string) {
		if (attacking) {
			if (!attackChoices.includes(code)) return;
			const free = attacking === 'free';
			attacking = null;
			onattack(code, free);
		} else if (targetStage === 'country' || targetStage === 'give') targetPick(code);
		else if (canAct && step.name === 'pick') onpick(code);
	}
	function doName(event: SubmitEvent) {
		event.preventDefault();
		if (canAct) onname(person);
	}

	// The typed name is cleared once the answer has gone in (or the turn is over).
	$effect(() => {
		if (step.name !== 'name') person = '';
	});

	// Put the cursor in the name box as soon as naming starts.
	let nameInput = $state<HTMLInputElement>();
	$effect(() => {
		if (step.name === 'name' && canAct) nameInput?.focus();
	});

	function formatClock(ms: number): string {
		const total = Math.ceil(ms / 1000);
		const h = Math.floor(total / 3600);
		const m = Math.floor((total % 3600) / 60);
		const s = total % 60;
		const mm = String(m).padStart(h > 0 ? 2 : 1, '0');
		return `${h > 0 ? `${h}:` : ''}${mm}:${String(s).padStart(2, '0')}`;
	}

	const secondsLeft = $derived(answerSecondsLeft(game, now));
	const answerFraction = $derived(
		step.name === 'name'
				? Math.max(
						0,
						Math.min(
							1,
							(step.paused ? step.paused.remainingMs : step.deadline - now) /
								((purpose === 'blitz'
									? (game.attack?.blitz?.seconds ?? CONFIG.blitzSeconds)
									: purpose === 'duel'
									? duelSecondsFor(game, step.for ?? actor.id)
									: purpose === 'defend'
									? CONFIG.revolutionSeconds
									: game.settings.answerSeconds + (effects.extraTime && actor.id === current.id ? CONFIG.extraTimeSeconds : 0)) *
									1000),
						),
					)
			: 0,
	);

	const seatProps = (id: string) => ({
		...stats[id],
		active: id === current.id && step.name !== 'over',
		order: game.turnOrder.indexOf(id) + 1,
		online: online ? (online[id] ?? false) : undefined,
		isMe: me === id,
		income: withFame ? fameIncome(game, id, map) : null,
		passages: (game.passages ?? []).filter((p) => p.player === id).map((p) => `${nameOf(p.through)} (${p.turnsLeft} ${p.turnsLeft === 1 ? 'turn' : 'turns'})`),
		ally: allyName(id),
	});
	/** 8: who a player is allied with, and the allies' combined chain (8.3). */
	function allyName(id: string): { name: string; colour: string; chain: number } | null {
		const ally = allyOf(game, id);
		return ally ? { name: nameOf(ally), colour: getPlayer(game, ally).colour, chain: alliedChain(game, [id, ally], map) } : null;
	}
	/** 8.4: end your alliance at the start of your turn. */
	const endAllianceWhy = $derived(endAllianceProblem(game, current.id));
	/** 8.2: the players this screen can tag in for their ally (online: you, if you may). */
	const tagPlayers = $derived(game.players.filter((p) => (me === null || me === p.id) && tagInProblem(game, p.id) === null).map((p) => p.id));

	// ---------- Fame and the shop (section 9; Slow-paced and Infinite) ----------
	/** The shop is open to the turn player on their turn: before drawing, picking, or while naming their own answer. */
	const shopOpen = $derived(
		withFame &&
			(me === null || me === current.id) &&
			(step.name === 'draw' || step.name === 'pick' || (step.name === 'name' && actor.id === current.id && purpose !== 'race' && purpose !== 'defend' && purpose !== 'duel' && purpose !== 'blitz')),
	);
	/** 4.8: the player picking holds a Passage: say so where they pick. */
	const passageHint = $derived.by(() => {
		const through = (game.passages ?? []).filter((p) => p.player === current.id).map((p) => nameOf(p.through));
		return through.length ? `, or beyond ${through.join(' and ')}’s countries (Passage)` : '';
	});
	const boxedIn = $derived(withFame && step.name === 'draw' && (me === null || me === current.id) && isBoxedIn(game, current.id, map));
</script>

<!-- The answer timer. Paused while the server searches: "Searching…", and no time is lost. -->
{#snippet answerTimer()}
	{@const paused = step.name === 'name' && !!step.paused}
	<div class="timer" class:paused role="timer" aria-label={paused ? 'Timer paused while searching' : `${secondsLeft} seconds left`}>
		<div class="timer-fill" style:width="{answerFraction * 100}%" class:low={!paused && (secondsLeft ?? 0) <= 5}></div>
		<span>{paused ? `Searching… (${secondsLeft} s left, paused)` : `${secondsLeft} s`}</span>
	</div>
{/snippet}

<!-- What the answer is for: the heading and a note (Back-Up, Revolution, Swap, Open Season, Sabotage). -->
{#snippet answerHeading()}
	{#if step.name === 'name' || step.name === 'check'}
		{#if purpose === 'defend'}
			<h2>Revolution! {actor.name} defends {country(step.country)}</h2>
			<p class="backup-note">
				{actor.id === me || me === null ? `${actor.name}: name` : `${actor.name} must name`} a new person from {country(step.country)}, any category, or it becomes free.
			</p>
		{:else if purpose === 'revolt'}
			<h2>{country(step.country)} is free: {actor.name} may claim it</h2>
			<p class="backup-note">Revolution: any category.</p>
		{:else if purpose === 'swap'}
			<h2>Swap: {catName(step.category)} from {country(step.country)}</h2>
			<p class="backup-note">If it’s accepted, {current.name} trades {country(step.give ?? '')} for {country(step.country)}.</p>
			{:else if purpose === 'duel'}
				<h2>⚔️ Duel: {catName(step.category)} from {country(step.country)}</h2>
				<p class="backup-note">
					{#if step.for}
						{actor.name} tags in for {nameOf(step.for)}.
					{:else}
						{actor.id === me || me === null ? `${actor.name}: your go` : `${actor.name}’s go`}
					{/if}
					({duelSecondsFor(game, step.for ?? actor.id)} s per answer).
				</p>
			{:else if purpose === 'blitz'}
				<h2>⚡ Blitz: {catName(step.category)} from {country(step.country)}</h2>
				<p class="backup-note">
					{step.for ? `${actor.name} tags in for ${nameOf(step.for)}` : actor.id === me || me === null ? `${actor.name}: name one person for each category` : `${actor.name} is naming one person for each category`}
					({game.attack?.blitz?.done.length ?? 0} of {CONFIG.blitzCategories.length} done; the clock stops while an answer is checked).
				</p>
			{:else if purpose === 'race'}
				<h2>Open Season: {country(step.country)}</h2>
			<p class="backup-note">
				{actor.name}’s go (any category).{step.queue?.length ? ` Next: ${step.queue.map(nameOf).join(', ')}.` : ''}
			</p>
		{:else}
			<h2>{catName(step.category)} from {country(step.country)}</h2>
			{#if backUpTry}<p class="backup-note">{actor.name}{canAct ? ': your Back-Up try' : ' is using Back-Up'}</p>{/if}
			{#if sabotage}<p class="backup-note">Sabotage: {nameOf(sabotage.by)} chose this for {nameOf(sabotage.player)}.</p>{/if}
		{/if}
	{/if}
{/snippet}

{#snippet pauseTimer(deadline: number, seconds: number)}
	{@const left = secondsTo(deadline)}
	<div class="timer" role="timer" aria-label="{left} seconds left">
		<div class="timer-fill" style:width="{Math.min(100, (left / seconds) * 100)}%" class:low={left <= 3}></div>
		<span>{left} s</span>
	</div>
{/snippet}

<div class="table">
	<header class="bar">
		<div class="turn-banner" style:--colour={current.colour}>
			{#if step.name === 'over'}
				Game over
			{:else}
				<span class="dot" aria-hidden="true"></span>
				<span><b>{current.name}</b>’s turn</span>
			{/if}
		</div>
		{#if game.settings.testMode}<span class="badge test" title="Everyone started with one of each wildcard and some Fame; no peace period">TEST MODE</span>{/if}
		{#if game.direction === -1 && game.players.length > 2 && step.name !== 'over'}<span class="badge" title="Reverse was played">⟲ Turn order reversed</span>{/if}
		<div class="clock" class:urgent={clockLeft(game, now) < 60_000} role="timer" aria-label="Game clock">
			{#if game.timeUp && step.name !== 'over'}
				<span class="last">Last turn</span>
			{:else}
				⏱ {formatClock(clockLeft(game, now))}
			{/if}
		</div>
		{@render actions?.()}
	</header>

	<div class="grid">
		<div class="side left">
			{#each layout.left as p (p.id)}
				<Seat player={p} {...seatProps(p.id)} />
			{/each}
		</div>
		<div class="top">
			{#each layout.top as p (p.id)}
				<Seat player={p} {...seatProps(p.id)} />
			{/each}
		</div>
		<div class="side right">
			{#each layout.right as p (p.id)}
				<Seat player={p} {...seatProps(p.id)} />
			{/each}
		</div>

		<div class="board">
			<Board {owners} {ownerNames} {selectable} {badges} {highlights} onpick={doPick} />
		</div>

		<!-- The deck and the turn, at the bottom like the mockup. -->
		<section class="deck-area" aria-label="The deck and this turn">
			<div class="cards">
				<button
					type="button"
					class="deck"
					onclick={doDraw}
					disabled={step.name !== 'draw' || !canAct}
					aria-label="Draw a card"
					title={step.name === 'draw' && canAct ? 'Draw a card' : ''}
				>
					<img src="/assets/cards/card-back.svg" alt="" width="630" height="880" />
				</button>
				{#if shownCard}
					<img class="face" src={shownCard.src} alt={shownCard.alt} width="630" height="880" />
				{:else if lastDraw?.card.kind === 'wildcard' && step.name === 'draw'}
					<img
						class="face"
						src={lastDraw.card.wildcard ? `/assets/cards/wildcards/wild-${lastDraw.card.wildcard}.svg` : '/assets/cards/card-wildcard.svg'}
						alt={lastDraw.card.wildcard ? `Wildcard: ${WILDCARD_NAMES[lastDraw.card.wildcard]}` : 'A wildcard (secret)'}
						width="630"
						height="880"
					/>
				{/if}
			</div>

			<div class="turn panel" aria-live="polite">
				{#if targeting && step.name === 'draw'}
					<!-- Playing a card that targets something: pick on the board first -->
					<h2>{WILDCARD_NAMES[targeting.wildcard]}</h2>
					<p>{targetPrompt}</p>
					{#if targetStage === 'player'}
						<div class="buttons">
							{#each targets?.players ?? [] as id (id)}
								<button
									type="button"
									class="btn btn-player"
									style:--colour={getPlayer(game, id).colour}
									onclick={() => {
										const t = targeting;
										targeting = null;
										if (t) onplay(t.player, t.wildcard, { player: id });
									}}
								>
									<span class="dot" aria-hidden="true"></span>{nameOf(id)}
								</button>
							{/each}
						</div>
					{:else if targetStage === 'category'}
						<div class="categories">
							{#each targets?.categories ?? [] as c (c)}
								<button type="button" class="category" style:--cat="var(--cat-{c})" onclick={() => targeting && finishTargeting(targeting, c)}>
									<img src={cardSrc(c)} alt="" width="630" height="880" />
									<span>{CATEGORY_NAMES[c]}</span>
								</button>
							{/each}
						</div>
					{:else}
						<p class="muted">The ones you can pick are glowing on the map.</p>
					{/if}
					<button type="button" class="btn btn-ghost-dark" onclick={() => (targeting = null)}>Cancel (keep the card)</button>
					{:else if step.name === 'offer'}
						<!-- 4.8: a Passage or Buy-out offer waits for the neighbour -->
						<h2>{step.kind === 'passage' ? 'Passage offer' : 'Buy-out offer'}</h2>
						<p>
							{nameOf(step.from)} offers {nameOf(step.to)} <b>⭐ {step.fame} Fame</b>
							{step.kind === 'passage'
								? `to cross ${nameOf(step.to)}’s countries for ${CONFIG.passageTurns} turns.`
								: `for ${country(step.country ?? '')}.`}
						</p>
						{#if me === null || me === step.to}
							<div class="buttons">
								<button type="button" class="btn btn-accept" onclick={() => onrespond(step.to, true)}>
									✓ Accept{me === null ? ` (${nameOf(step.to)})` : ''}
								</button>
								<button type="button" class="btn btn-reject" onclick={() => onrespond(step.to, false)}>
									✗ Refuse{me === null ? ` (${nameOf(step.to)})` : ''}
								</button>
							</div>
							<p class="muted small">No answer in time counts as a refusal.</p>
						{:else}
							<p class="muted">Waiting for {nameOf(step.to)} to accept or refuse…</p>
						{/if}
						{@render pauseTimer(step.deadline, CONFIG.offerSeconds)}
					{:else if step.name === 'alliance'}
						<!-- 8.1: the alliance offer waits for the other player -->
						<h2>🤝 Alliance offer</h2>
						<p>
							{nameOf(step.from)} offers {nameOf(step.to)} an alliance: you can’t attack, Revolution, Swap or Sabotage each other, your
							countries count as connected, and together a chain of {CONFIG.allianceWinChain} wins when the time runs out.
						</p>
						{#if me === null || me === step.to}
							<div class="buttons">
								<button type="button" class="btn btn-accept" onclick={() => onally(step.to, true)}>
									✓ Accept{me === null ? ` (${nameOf(step.to)})` : ''}
								</button>
								<button type="button" class="btn btn-reject" onclick={() => onally(step.to, false)}>
									✗ Refuse{me === null ? ` (${nameOf(step.to)})` : ''}
								</button>
							</div>
							<p class="muted small">No answer in time counts as a refusal.</p>
						{:else}
							<p class="muted">Waiting for {nameOf(step.to)} to accept or refuse…</p>
						{/if}
						{@render pauseTimer(step.deadline, CONFIG.allianceOfferSeconds)}
					{:else if step.name === 'draw' && attacking}
					<!-- 9.4: attack with Fame (or 9.7's free attack): pick the country on the map -->
					<h2>⚔️ {attacking === 'free' ? 'Free attack' : 'Attack'}</h2>
					<p>
						{attacking === 'free'
							? 'Pick any country with no defences. It costs nothing.'
							: `Pick a country to attack (glowing): another player’s, next to yours${game.players.find((p) => p.id === current.id)?.upgrades?.includes('navy') ? ' or anywhere (Navy)' : ''}. It costs ⭐ ${CONFIG.attackCostFame}, ${CONFIG.attackCostFame + CONFIG.castleAttackExtra} for a Castle.`}
					</p>
					<p class="muted small">The duel starts after a short pause (the owner may play Shield).</p>
					<button type="button" class="btn btn-ghost-dark" onclick={() => (attacking = null)}>Cancel</button>
				{:else if step.name === 'draw' && attackedThisTurn}
					<!-- 9.3 Blitzkrieg: a second attack, or end the turn (no claim after attacking) -->
					{#if canAct}
						<h2>⚡ Blitzkrieg: attack again?</h2>
						<p>You can make {attacksAllowed(game, current.id) - (effects.attacks ?? 0)} more attack this turn, or end your turn.</p>
						<div class="buttons">
							<button type="button" class="btn btn-primary" disabled={attackWhy !== null} title={attackWhy ?? ''} onclick={() => (attacking = 'fame')}>⚔️ Attack again (⭐ {CONFIG.attackCostFame})</button>
							<button type="button" class="btn btn-ghost-dark" onclick={onendturn}>End my turn</button>
						</div>
						{#if attackWhy}<p class="muted small">{attackWhy}</p>{/if}
					{:else}
						<h2>{current.name} may attack again (Blitzkrieg)…</h2>
					{/if}
				{:else if step.name === 'draw'}
					{#if canAct}
						<h2>
							{#if effects.played === 'double-trouble' && effects.claimsLeft === 1}
								Double Trouble: draw your second card
							{:else}
								{me ? 'Your turn: draw a card' : `${current.name}, draw a card`}
							{/if}
						</h2>
						{#if effects.played === 'passport'}
							<p><b>Passport:</b> you can claim a free country anywhere on the map.</p>
						{:else if effects.played === 'double-trouble'}
							<p><b>Double Trouble:</b> claim {effects.claimsLeft === 2 ? 'two countries this turn' : 'your second country'}.</p>
						{:else if !effects.played && handOwner?.id === current.id}
							<p class="muted">You can play a wildcard first: tap a card in your hand below.</p>
						{:else}
							<p class="muted">Everyone sees the category.</p>
						{/if}
						{#if effects.played === 'spy'}<p class="muted"><b>Spy:</b> the cards are in the order you chose.</p>{/if}
						{#if effects.played === 'fortress' || effects.played === 'sabotage' || effects.played === 'reverse' || effects.played === 'jackpot' || effects.played === 'embargo' || effects.played === 'alliance'}
							<p class="muted">{WILDCARD_NAMES[effects.played]} played. Now play your turn as usual.</p>
						{/if}
						{#if lastDraw?.player === current.id && lastDraw.card.kind === 'wildcard' && effects.played}
							<p class="muted">You drew a wildcard: it goes to your hand. Draw again.</p>
						{/if}
						{#if boxedIn}
							<BoxedIn {game} playerId={current.id} {map} {country} {nameOf} {onoffer} />
						{/if}
						<div class="buttons">
							<button type="button" class="btn btn-primary" onclick={doDraw}>Draw a card</button>
							{#if withFame}
								<button type="button" class="btn btn-attack" disabled={attackWhy !== null} title={attackWhy ?? 'Attack instead of claiming'} onclick={() => (attacking = 'fame')}>
									⚔️ Attack (⭐ {CONFIG.attackCostFame})
								</button>
							{/if}
							{#if freeAttack}
								<button type="button" class="btn btn-attack" onclick={() => (attacking = 'free')}>⚔️ Free attack</button>
							{/if}
							{#if endAllianceWhy === null}
								<!-- 8.4: end the alliance peacefully at the start of your turn -->
								<button
									type="button"
									class="btn btn-ghost-dark"
									title="End your alliance with {nameOf(allyOf(game, current.id) ?? '')} (then play your turn as usual)"
									onclick={() => confirm(`End your alliance with ${nameOf(allyOf(game, current.id) ?? '')}?`) && onendalliance()}
								>
									🤝 End alliance
								</button>
							{/if}
						</div>
						{#if withFame && attackWhy}<p class="muted small">Attack: {attackWhy}</p>{/if}
					{:else}
						<h2>Waiting for {current.name} to draw a card…</h2>
						{#if online && !online[current.id]}
							<p class="muted">{current.name} is offline. Their turn passes if they don’t come back in time.</p>
						{/if}
					{/if}
				{:else if step.name === 'spy'}
					<!-- Spy: only the spy sees the cards; they put them back in any order -->
					<h2>Spy: the next {CONFIG.spyCards} cards</h2>
					{#if canAct && spyCards.length > 0}
						<p>Tap the cards in the order they should come, first card first.</p>
						<div class="spy-cards">
							{#each spyCards as card, i (i)}
								{@const place = spyOrder.indexOf(i)}
								<button
									type="button"
									class="spy-card"
									class:placed={place >= 0}
									disabled={place >= 0}
									onclick={() => (spyOrder = [...spyOrder, i])}
									aria-label="{cardName(card)}{place >= 0 ? `, card ${place + 1}` : ''}"
								>
									<img src={cardArt(card)} alt="" width="630" height="880" />
									{#if place >= 0}<span class="place">{place + 1}</span>{/if}
								</button>
							{/each}
						</div>
						<div class="buttons">
							<button type="button" class="btn btn-primary" disabled={spyOrder.length !== spyCards.length} onclick={() => onarrange(spyOrder)}>
								Put them back in this order
							</button>
							{#if spyOrder.length > 0}
								<button type="button" class="btn btn-ghost-dark" onclick={() => (spyOrder = [])}>Start again</button>
							{:else}
								<button type="button" class="btn btn-ghost-dark" onclick={() => onarrange(spyCards.map((_, i) => i))}>Keep this order</button>
							{/if}
						</div>
						{#if me === null}<p class="muted small">Everyone else: look away!</p>{/if}
					{:else}
						<p>{current.name} is looking at the next {CONFIG.spyCards} cards and putting them back in any order.</p>
					{/if}
				{:else if step.name === 'shield'}
					<!-- 6.4 Shield: a short pause whenever Revolution or Swap targets a country -->
					{#if step.action === 'attack'}
						<h2>⚔️ {nameOf(step.by)} attacks {country(step.country)}!</h2>
						<p>
							{nameOf(step.by)} challenges {nameOf(step.owner)}’s {country(step.country)} to {game.settings.attackStyle === 'blitz' && game.attack?.via !== 'betrayal' ? 'a Blitz' : 'a duel'}{game.defences?.[step.country]
								? ` (it has a ${DEFENCE_NAMES[game.defences[step.country]]})`
								: ''}.
						</p>
					{:else}
						<h2>{WILDCARD_NAMES[step.action]} on {country(step.country)}!</h2>
						<p>
							{nameOf(step.by)} targets {nameOf(step.owner)}’s {country(step.country)}{step.action === 'swap' && step.give
								? `, offering ${country(step.give)}`
								: ''}.
						</p>
					{/if}
					<p class="muted">A moment for {nameOf(step.owner)} to play Shield, if they hold it.</p>
					{#each anytimePlayers as id (id)}
						<button type="button" class="btn btn-primary" onclick={() => onplay(id, 'shield')}>
							Play Shield{me === null ? ` (${nameOf(id)})` : ''}
						</button>
					{/each}
					{@render pauseTimer(step.deadline, CONFIG.shieldSeconds)}
				{:else if step.name === 'race'}
					<!-- Open Season online: everyone races at once -->
					<h2>Open Season: {country(step.country)}</h2>
					<p>Everyone: name anyone famous from {country(step.country)} (any category). The first accepted answer wins it.</p>
					{@render race?.()}
					{@render pauseTimer(step.deadline, game.settings.answerSeconds)}
				{:else if step.name === 'scout'}
					<!-- 9.3 Scouts: the attacker picks the duel's category -->
					<h2>🔭 Scouts: pick the duel’s category</h2>
					{#if me === null || me === game.attack?.attacker}
						<div class="categories">
							{#each step.categories as c (c)}
								<button type="button" class="category" style:--cat="var(--cat-{c})" onclick={() => onscout(c)}>
									<img src={cardSrc(c)} alt="" width="630" height="880" />
									<span>{CATEGORY_NAMES[c]}</span>
								</button>
							{/each}
						</div>
					{:else}
						<p>{nameOf(game.attack?.attacker ?? current.id)} is choosing the duel’s category.</p>
					{/if}
					{@render pauseTimer(step.deadline, CONFIG.scoutsSeconds)}
				{:else if step.name === 'choose'}
					<!-- KnowItAll: choose any category instead of drawing -->
					<h2>KnowItAll: choose a category</h2>
					{#if canAct}
						<div class="categories">
							{#each choosable as c (c)}
								<button type="button" class="category" style:--cat="var(--cat-{c})" onclick={() => oncategory(c)}>
									<img src={cardSrc(c)} alt="" width="630" height="880" />
									<span>{CATEGORY_NAMES[c]}</span>
								</button>
							{/each}
						</div>
					{:else}
						<p>{current.name} played KnowItAll and is choosing a category.</p>
					{/if}
				{:else if step.name === 'pick'}
					<h2>{CATEGORY_NAMES[step.category]}</h2>
					{#if canAct}
						<p>
							<b>{me ? 'You' : current.name}</b>, pick a free country
							{firstCountry || game.settings.freePlacement || effects.anywhere ? 'anywhere on the map' : `next to ${me ? 'your' : 'their'} empire${allyOf(game, current.id) ? ` or ${nameOf(allyOf(game, current.id) ?? '')}’s (your ally)` : ''}`}{effects.anywhere ? ' (Passport)' : ''}{passageHint}. The ones you can
							pick are glowing ({claimable.length}).
						</p>
						{#if game.lastFailed && claimable.includes(game.lastFailed.country)}
							<p class="muted">{country(game.lastFailed.country)} is still free after the last try: you can go for it.</p>
						{/if}
					{:else}
						<p>{current.name} is picking a country.</p>
					{/if}
				{:else if step.name === 'name' && !canAct}
					{@render answerHeading()}
					<p>{step.paused ? `${actor.name}’s search is running…` : `${actor.name} is thinking of a name…`}</p>
					{@render answerTimer()}
				{:else if step.name === 'name' && name}
					{@render answerHeading()}
					<p class="muted">{catHint(step.category)}.</p>
					{@render name()}
					{@render answerTimer()}
				{:else if step.name === 'name'}
					{@render answerHeading()}
					<p class="muted">{catHint(step.category)}.</p>
					<form class="name-form" onsubmit={doName}>
						<label class="visually-hidden" for="person">Name a person</label>
						<input
							bind:this={nameInput}
							id="person"
							class="input"
							bind:value={person}
							autocomplete="off"
							placeholder="Name a person"
							maxlength="100"
						/>
						<button type="submit" class="btn btn-primary">Answer</button>
					</form>
					{@render answerTimer()}
				{:else if step.name === 'check'}
					{#if backUpTry}<p class="backup-note">{actor.name}’s Back-Up try</p>{/if}
					{#if purpose === 'duel'}<p class="backup-note">⚔️ Duel: {actor.name}’s answer{step.for ? ` for ${nameOf(step.for)}` : ''}</p>{/if}
					{#if purpose === 'blitz'}<p class="backup-note">⚡ Blitz: {actor.name}’s answer for {catName(step.category)} (the clock is stopped)</p>{/if}
					{#if purpose === 'defend' || purpose === 'revolt' || purpose === 'swap' || purpose === 'race'}
						<p class="backup-note">
							{purpose === 'defend' ? 'Revolution: the owner’s answer' : purpose === 'revolt' ? 'Revolution' : purpose === 'swap' ? 'Swap' : 'Open Season'}
						</p>
					{/if}
					{@render check()}
				{:else if step.name === 'backup'}
					<!-- 6.4: a short pause after every failed claim, the same for everyone -->
					<h2>{country(step.country)} is still free</h2>
					<p class="muted">A moment for anyone holding Back-Up to try it ({catName(step.category)}).</p>
					{#each anytimePlayers as id (id)}
						<button type="button" class="btn btn-primary" onclick={() => onplay(id, 'back-up')}>
							Play Back-Up{me === null ? ` (${nameOf(id)})` : ''}
						</button>
					{/each}
					<div class="timer" role="timer" aria-label="{backUpLeft} seconds left">
						<div class="timer-fill" style:width="{Math.min(100, (backUpLeft / CONFIG.backUpSeconds) * 100)}%"></div>
						<span>{backUpLeft} s</span>
					</div>
				{/if}

				{#if game.attack && (step.name === 'name' || step.name === 'check' || step.name === 'scout') }
					<Duel {game} {me} {nameOf} {country} {ongiveup} onreinforce={(id) => onbuy(id, 'reinforcements')} {tagPlayers} {ontagin} {onblitzcat} />
				{/if}

				{#if shopOpen && !targeting && !attacking}
					<Shop {game} playerId={current.id} owner={me === null ? `${current.name}’s` : 'Your'} {country} onbuy={(item, code) => onbuy(current.id, item, code)} />
				{/if}

				{#if handOwner && step.name !== 'over'}
					<WildcardHand
						owner={me === null ? `${handOwner.name}’s wildcards` : 'Your wildcards'}
						cards={handOwner.hand ?? []}
						whyNot={whyNot(handOwner.id)}
						onplay={(card) => playCard(handOwner.id, card)}
					/>
				{/if}

				{#if message}
					<p class="alert alert-error" role="alert">{message}</p>
				{/if}

				{#if (feed.length > 0 || notice) && step.name !== 'over'}
					<ul class="feed">
						{#if notice}<li>{notice}</li>{/if}
						{#each feed as line, i (i)}
							<li>{line}</li>
						{/each}
					</ul>
				{/if}
			</div>
		</section>
	</div>

	{#if step.name === 'over' && game.result}
		<div class="over-backdrop">
			<div class="over panel" role="dialog" aria-modal="true" aria-labelledby="over-heading">
				<h2 id="over-heading">
					{#if game.result.alliances?.length}
						🤝 {game.result.winners.map(nameOf).join(' and ')} win together!
					{:else if game.result.winners.length === 1}
						{nameOf(game.result.winners[0])} wins!
					{:else}
						{game.result.winners.map(nameOf).join(' and ')} share the win!
					{/if}
				</h2>
				{#if game.result.alliances?.length}
					<p class="muted">
						Allies whose empires together form a chain of {CONFIG.allianceWinChain} or more win together ({game.result.alliances
							.map((a) => `${a.players.map(nameOf).join(' + ')}: chain ${a.chain}`)
							.join('; ')}).
					</p>
				{:else}
					<p class="muted">Biggest empire when the time ran out. Ties go to the longest chain.</p>
				{/if}
				<ol class="standings">
					{#each game.result.standings as s (s.player)}
						<li style:--colour={getPlayer(game, s.player).colour}>
							<span class="dot" aria-hidden="true"></span>
							<span class="who">{nameOf(s.player)}</span>
							<span>{s.score} {s.score === 1 ? 'point' : 'points'}</span>
							<span class="muted">chain {s.chain}</span>
							{#if s.breakdown}
								<!-- 5.3: how the score is made up -->
								<span class="breakdown">
									{s.breakdown.countries} {s.breakdown.countries === 1 ? 'country' : 'countries'}{s.breakdown.starred
										? ` (${s.breakdown.starred} ★ worth ${CONFIG.starredPoints})`
										: ''} = {s.breakdown.countryPoints}{#each s.breakdown.continents as c (c.continent)}{` + ${CONTINENT_NAMES[c.continent]} ${c.bonus}`}{/each}
								</span>
							{/if}
						</li>
					{/each}
				</ol>
				{@render over()}
			</div>
		</div>
	{/if}
</div>

<style>
	.table {
		max-width: 1500px;
		margin: 0 auto;
		padding: 0 16px 32px;
	}

	.bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px 16px;
		margin-bottom: 12px;
	}
	.turn-banner {
		display: flex;
		align-items: center;
		gap: 10px;
		font-size: var(--text-xl);
		font-weight: var(--weight-semibold);
	}
	.dot {
		flex: none;
		width: 24px;
		height: 24px;
		border-radius: 50%;
		background: var(--colour);
		border: 2px solid #000;
	}
	.clock {
		margin-left: auto;
		background: #fff;
		color: var(--color-ink);
		border-radius: 999px;
		padding: 4px 16px;
		font-size: var(--text-xl);
		font-weight: var(--weight-bold);
		font-variant-numeric: tabular-nums;
	}
	.clock.urgent {
		color: var(--color-danger);
	}
	.last {
		color: var(--color-danger);
	}

	/* Phones: board first, then the deck and turn, then the seats. */
	.grid {
		display: grid;
		gap: 12px;
		grid-template-columns: 1fr;
		grid-template-areas:
			'board'
			'deck'
			'top'
			'left'
			'right';
	}
	.board {
		grid-area: board;
		min-width: 0;
	}
	.top {
		grid-area: top;
	}
	.left {
		grid-area: left;
	}
	.right {
		grid-area: right;
	}
	.deck-area {
		grid-area: deck;
	}
	.side,
	.top {
		display: grid;
		gap: 12px;
		align-content: start;
	}
	.top:empty {
		display: none;
	}

	/* Wide screens: the mockup's layout. Seats left and right, one on top, the deck below. */
	@media (min-width: 1100px) {
		.grid {
			grid-template-columns: minmax(200px, 250px) minmax(0, 1fr) minmax(200px, 250px);
			grid-template-areas:
				'.    top   .'
				'left board right'
				'.    deck  .';
		}
		.top {
			justify-self: center;
			width: min(100%, 360px);
		}
		.side {
			align-content: center;
		}
	}

	.deck-area {
		display: flex;
		flex-wrap: wrap;
		gap: 16px;
		align-items: flex-start;
		justify-content: center;
	}
	.cards {
		display: flex;
		align-items: flex-start;
		gap: 12px;
	}
	.deck,
	.face {
		width: 110px;
		height: auto;
	}
	.deck {
		padding: 0;
		border: 0;
		background: none;
		border-radius: 10px;
		cursor: pointer;
		/* A small stack under the top card. */
		box-shadow:
			4px 4px 0 #fff,
			4px 4px 0 2px rgb(0 0 0 / 0.3),
			8px 8px 0 #fff,
			8px 8px 0 2px rgb(0 0 0 / 0.3);
	}
	.deck img,
	.face {
		display: block;
		border-radius: 10px;
	}
	.deck img {
		width: 100%;
		height: auto;
	}
	.face {
		box-shadow: var(--shadow-card);
	}
	.deck:disabled {
		cursor: default;
	}
	.deck:not(:disabled):hover {
		transform: translateY(-3px);
	}
	.deck:focus-visible {
		outline: 3px solid #fff;
		outline-offset: 4px;
	}

	.turn {
		flex: 1 1 22rem;
		max-width: 36rem;
		padding: 16px 18px;
		display: grid;
		gap: 8px;
	}
	/* :global so it also styles the check step, which the page passes in. */
	.turn :global(h2) {
		margin: 0;
		font-size: var(--text-xl);
	}
	.turn :global(p) {
		margin: 0;
	}
	/* Paused answer timer: striped, so it's clearly not running. */
	.turn :global(.timer.paused .timer-fill) {
		background: repeating-linear-gradient(45deg, #b9b9b9 0 8px, #d6d6d6 8px 16px);
	}
	.badge {
		background: rgb(0 0 0 / 0.25);
		border-radius: 999px;
		padding: 4px 12px;
		font-weight: var(--weight-semibold);
		font-size: var(--text-sm);
	}
	.badge.test {
		background: #fff;
		color: var(--color-danger);
		border: 2px solid var(--color-danger);
		letter-spacing: 0.08em;
		font-weight: var(--weight-bold);
	}
	.small {
		font-size: var(--text-sm);
	}
	.buttons {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.btn-attack {
		background: #d9153b;
		color: #fff;
		border: 2px solid #7a0b20;
	}
	.btn-attack:disabled {
		opacity: 0.55;
	}
	.btn-player {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		background: #fff;
		color: var(--color-ink);
		border: 2px solid var(--color-line-strong);
	}
	.btn-player .dot {
		width: 16px;
		height: 16px;
	}
	.btn-ghost-dark {
		background: none;
		border: 2px solid var(--color-line-strong);
		color: var(--color-ink);
	}
	/* Spy: the next cards, tapped in order */
	.spy-cards {
		display: flex;
		gap: 10px;
	}
	.spy-card {
		position: relative;
		padding: 0;
		border: 0;
		background: none;
		cursor: pointer;
		border-radius: 10px;
	}
	.spy-card img {
		display: block;
		width: 84px;
		height: auto;
		border-radius: 10px;
		box-shadow: var(--shadow-card);
	}
	.spy-card.placed img {
		opacity: 0.55;
	}
	.spy-card:disabled {
		cursor: default;
	}
	.spy-card:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	.place {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		font-size: var(--text-2xl);
		font-weight: var(--weight-bold);
		color: #000;
		text-shadow: 0 0 6px #fff;
	}
	.backup-note {
		font-weight: var(--weight-bold);
		color: var(--cat-wildcard);
	}
	/* KnowItAll: the five category cards to choose from */
	.categories {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.category {
		display: grid;
		justify-items: center;
		gap: 4px;
		width: 84px;
		padding: 6px;
		border: 2px solid var(--cat);
		border-radius: 10px;
		background: #fff;
		color: var(--color-ink);
		cursor: pointer;
		font-size: 12px;
		font-weight: var(--weight-semibold);
		line-height: 1.2;
		text-align: center;
	}
	.category img {
		width: 56px;
		height: auto;
		border-radius: 6px;
	}
	.category:hover {
		background: var(--color-panel-soft);
	}
	.category:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	.name-form {
		display: flex;
		gap: 8px;
	}
	.name-form .input {
		flex: 1;
	}
	.feed {
		margin: 4px 0 0;
		padding: 8px 0 0;
		border-top: 1px solid #ddd;
		list-style: none;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
		display: grid;
		gap: 2px;
	}
	.feed li:first-child {
		color: var(--color-ink);
		font-weight: var(--weight-semibold);
	}

	.over-backdrop {
		position: fixed;
		inset: 0;
		background: rgb(0 0 0 / 0.55);
		display: grid;
		place-items: center;
		padding: 16px;
		z-index: 20;
	}
	.over {
		width: min(100%, 28rem);
		display: grid;
		gap: 12px;
	}
	.over h2 {
		margin: 0;
		font-size: var(--text-2xl);
	}
	.over p,
	.over :global(p) {
		margin: 0;
	}
	.standings {
		margin: 0;
		padding: 0;
		list-style: none;
		display: grid;
		gap: 6px;
	}
	.standings li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 2px 10px;
		font-weight: var(--weight-semibold);
	}
	.breakdown {
		flex-basis: 100%;
		padding-left: 34px;
		font-size: var(--text-sm);
		font-weight: var(--weight-regular);
		color: var(--color-ink-muted);
	}
	.standings .who {
		flex: 1;
	}

</style>
