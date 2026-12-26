-- Migration number: 0001 	 Accounts: users and their log-in sessions (Phase 1).
-- Never edit a migration that is already live: add a new numbered file instead.
-- Times are milliseconds since 1970 (JavaScript's Date.now()).

CREATE TABLE users (
	id TEXT PRIMARY KEY NOT NULL,             -- random UUID
	email TEXT NOT NULL UNIQUE,               -- trimmed, in small letters; only used to log in
	display_name TEXT NOT NULL,               -- shown at the table; doesn't have to be unique
	password_hash TEXT NOT NULL,              -- pbkdf2-sha256$<iterations>$<salt>$<key>, see src/lib/password.ts
	created_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL
);

CREATE TABLE sessions (
	-- SHA-256 of the token in the visitor's cookie (never the token itself), so a
	-- copy of the database can't be used to log in as someone.
	id TEXT PRIMARY KEY NOT NULL,
	user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
	expires_at INTEGER NOT NULL,
	created_at INTEGER NOT NULL
);

-- Find (and delete) a user's sessions quickly.
CREATE INDEX sessions_user_id_idx ON sessions (user_id);
