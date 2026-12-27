-- Migration number: 0002 	 Name checks (Phase 5): Wikimedia cache, suggestions, extra people.
-- Never edit a migration that is already live: add a new numbered file instead.
-- Times are milliseconds since 1970 (JavaScript's Date.now()).

-- Every Wikipedia/Wikidata answer, so repeated names are instant (src/server/wikimedia.ts).
CREATE TABLE wikimedia_cache (
	key TEXT PRIMARY KEY NOT NULL,            -- e.g. "person:Q615", "search:messi"
	value TEXT NOT NULL,                      -- JSON
	fetched_at INTEGER NOT NULL
);

-- "Suggest a person" (rulebook 3.6): sent by players, reviewed by the owner at /admin/suggestions.
CREATE TABLE suggestions (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
	name TEXT NOT NULL,
	country TEXT NOT NULL,                    -- country code from countries.json
	category TEXT NOT NULL,                   -- athletes, history-science, celebrities, fictional
	note TEXT,
	status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
	created_at INTEGER NOT NULL,
	reviewed_at INTEGER
);
CREATE INDEX suggestions_status_idx ON suggestions (status, created_at);

-- Approved people: checked before Wikipedia, so they're accepted in future games.
CREATE TABLE extra_people (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	name TEXT NOT NULL,
	name_key TEXT NOT NULL,                   -- the name tidied up for searching (lower case, no accents)
	country TEXT NOT NULL,
	category TEXT NOT NULL,
	note TEXT,
	suggestion_id INTEGER REFERENCES suggestions (id) ON DELETE SET NULL,
	created_at INTEGER NOT NULL
);
CREATE INDEX extra_people_name_idx ON extra_people (name_key);
