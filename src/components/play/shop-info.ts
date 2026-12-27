// What each shop item is called and does (rulebook 9.3, 9.5, 9.6), for the shop and the seats.
import { CONFIG } from '../../../shared/config';
import type { ShopItemId } from '../../../shared/engine';

export const SHOP_INFO: Record<ShopItemId, { name: string; icon: string; text: string }> = {
	wildcard: { name: 'Wildcard', icon: '🃏', text: 'Draw from the wildcards only. Before you draw.' },
	're-roll': { name: 'Re-roll', icon: '🔄', text: 'Redraw your category, once this turn. Before you pick a country.' },
	'extra-time': { name: 'Extra time', icon: '⏱', text: `+${CONFIG.extraTimeSeconds} seconds for this turn’s answer.` },
	veterans: { name: 'Veterans', icon: '🎖️', text: `+${CONFIG.veteransSeconds} seconds per answer in duels you start.` },
	scouts: { name: 'Scouts', icon: '🔭', text: `When you attack, draw ${CONFIG.scoutsCategories} categories and pick one. Needs Veterans.` },
	blitzkrieg: { name: 'Blitzkrieg', icon: '⚡', text: 'You can attack twice per turn. Needs Scouts.' },
	navy: { name: 'Navy', icon: '⚓', text: 'You can attack countries that don’t border yours. Buy any time.' },
	wall: { name: 'Wall', icon: '🧱', text: 'Level 1: the defender can skip 1 answer in a duel for this country.' },
	fort: { name: 'Fort', icon: '🛡️', text: 'Level 2 (on a Wall): the defender can skip 2 answers.' },
	castle: { name: 'Castle', icon: '🏯', text: `Level 3 (on a Fort): 3 skips, and attacking it costs ${CONFIG.castleAttackExtra} Fame extra.` },
	reinforcements: { name: 'Reinforcements', icon: '🪖', text: '1 extra skip for this duel only.' },
};

/** 9.5: the defence level's name (1 Wall, 2 Fort, 3 Castle). */
export const DEFENCE_NAMES = ['', 'Wall', 'Fort', 'Castle'] as const;
