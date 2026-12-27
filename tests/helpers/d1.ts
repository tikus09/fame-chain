// A stand-in for Cloudflare D1 in tests: Node's built-in SQLite (node:sqlite),
// in memory, with our real migrations applied. It copies just the parts of
// the D1 API our code uses: prepare(sql).bind(...).first() / .all() / .run().
// D1 is SQLite too, so the SQL behaves the same.
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const migrationsDir = fileURLToPath(new URL('../../migrations/', import.meta.url));

class Statement {
	private values: SQLInputValue[] = [];

	constructor(
		private sqlite: DatabaseSync,
		private sql: string,
	) {}

	bind(...values: unknown[]): Statement {
		this.values = values as SQLInputValue[];
		return this;
	}

	async first<T>(): Promise<T | null> {
		const row = this.sqlite.prepare(this.sql).get(...this.values);
		return (row as T | undefined) ?? null;
	}

	async all<T>(): Promise<{ results: T[] }> {
		return { results: this.sqlite.prepare(this.sql).all(...this.values) as T[] };
	}

	async run(): Promise<{ success: true; meta: { changes: number } }> {
		const info = this.sqlite.prepare(this.sql).run(...this.values);
		return { success: true, meta: { changes: Number(info.changes) } };
	}
}

/** A fresh, empty database with every migration applied. */
export function createTestDb(): { db: D1Database; sqlite: DatabaseSync } {
	const sqlite = new DatabaseSync(':memory:');
	// D1 checks foreign keys (ON DELETE CASCADE etc.); make SQLite do it too.
	sqlite.exec('PRAGMA foreign_keys = ON;');
	for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()) {
		sqlite.exec(readFileSync(migrationsDir + file, 'utf8'));
	}
	const db = {
		prepare: (sql: string) => new Statement(sqlite, sql),
		// Like D1: all statements in one transaction, all or nothing.
		async batch(statements: Statement[]) {
			sqlite.exec('BEGIN');
			try {
				const results = [];
				for (const s of statements) results.push(await s.run());
				sqlite.exec('COMMIT');
				return results;
			} catch (error) {
				sqlite.exec('ROLLBACK');
				throw error;
			}
		},
	};
	return { db: db as unknown as D1Database, sqlite };
}
