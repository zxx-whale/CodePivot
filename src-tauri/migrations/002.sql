CREATE TABLE resources(id INTEGER PRIMARY KEY AUTOINCREMENT, payload TEXT NOT NULL CHECK(json_valid(payload)));
PRAGMA user_version=2;
