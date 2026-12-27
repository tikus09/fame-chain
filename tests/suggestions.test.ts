import { beforeEach, describe, expect, it } from 'vitest';
import {
	createSuggestion,
	getExtraPerson,
	judgeExtraPerson,
	listSuggestions,
	reviewSuggestion,
	searchExtraPeople,
	suggestionProblem,
} from '../src/lib/suggestions';
import { createTestDb } from './helpers/d1';

let db: D1Database;
let sqlite: ReturnType<typeof createTestDb>['sqlite'];

beforeEach(() => {
	({ db, sqlite } = createTestDb());
	sqlite
		.prepare('INSERT INTO users (id, email, display_name, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
		.run('u1', 'anna@example.com', 'Anna', 'x', 0, 0);
});

const pele = { name: 'Edson Arantes', country: 'BRA', category: 'athletes', note: 'Pelé’s real name' };

describe('suggesting a person (3.6)', () => {
	it('checks the name, country, category and note', () => {
		expect(suggestionProblem(pele)).toBeNull();
		expect(suggestionProblem({ ...pele, name: ' ' })).toMatch(/name/);
		expect(suggestionProblem({ ...pele, country: 'ZZZ' })).toMatch(/country/);
		expect(suggestionProblem({ ...pele, category: 'friends-family' })).toMatch(/category/);
		expect(suggestionProblem({ ...pele, note: 'x'.repeat(501) })).toMatch(/note/);
	});

	it('is saved as pending, with who sent it', async () => {
		const { id } = await createSuggestion(db, 'u1', pele, 1000);
		expect(id).toBe(1);
		expect(await listSuggestions(db, 'pending')).toEqual([
			expect.objectContaining({ id: 1, userName: 'Anna', name: 'Edson Arantes', country: 'BRA', category: 'athletes', status: 'pending' }),
		]);
	});
});

describe('the owner reviews suggestions', () => {
	it('approving adds the person to the extra people, who are then found and accepted', async () => {
		const { id } = await createSuggestion(db, 'u1', pele);
		expect(await reviewSuggestion(db, id!, true, 2000)).toEqual({});
		expect(await listSuggestions(db, 'pending')).toEqual([]);
		expect((await listSuggestions(db, 'approved'))[0]).toMatchObject({ id, reviewedAt: 2000 });

		const found = await searchExtraPeople(db, 'arantes');
		expect(found).toEqual([{ id: 'extra:1', label: 'Edson Arantes', description: expect.stringContaining('Brazil') }]);
		const person = (await getExtraPerson(db, 1))!;
		expect(judgeExtraPerson(person, 'BRA', 'athletes')).toMatchObject({ accepted: true });
		expect(judgeExtraPerson(person, 'ARG', 'athletes')).toMatchObject({ accepted: false, reason: 'Not from Argentina (added for Brazil)' });
		expect(judgeExtraPerson(person, 'BRA', 'celebrities')).toMatchObject({ accepted: false });
	});

	it('rejecting keeps them out', async () => {
		const { id } = await createSuggestion(db, 'u1', pele);
		await reviewSuggestion(db, id!, false);
		expect(await searchExtraPeople(db, 'arantes')).toEqual([]);
		expect((await listSuggestions(db, 'rejected'))[0]).toMatchObject({ id, status: 'rejected' });
	});

	it('a suggestion can only be reviewed once', async () => {
		const { id } = await createSuggestion(db, 'u1', pele);
		await reviewSuggestion(db, id!, true);
		expect((await reviewSuggestion(db, id!, true)).error).toMatch(/already/);
		expect((await reviewSuggestion(db, 99, true)).error).toMatch(/doesn’t exist/);
	});

	it('search ignores accents and capitals, and isn’t fooled by % or _', async () => {
		const { id } = await createSuggestion(db, 'u1', { ...pele, name: 'Zoë Fernández' });
		await reviewSuggestion(db, id!, true);
		expect(await searchExtraPeople(db, 'FERNANDEZ')).toHaveLength(1);
		expect(await searchExtraPeople(db, '%')).toEqual([]);
		expect(await searchExtraPeople(db, 'z_e')).toEqual([]);
	});
});
