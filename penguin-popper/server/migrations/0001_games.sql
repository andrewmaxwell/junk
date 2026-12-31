-- One row per game. It's added when the game starts and filled in when it ends.
CREATE TABLE games (
  id INTEGER PRIMARY KEY,
  ticket TEXT UNIQUE, -- the secret the player needs to finish this game; NULL for games from 2010
  started INTEGER, -- when, in milliseconds
  seconds INTEGER, -- how long they survived, or NULL until then
  name TEXT,
  date INTEGER -- when it ended, in milliseconds
);

CREATE INDEX best ON games (seconds DESC, date);
CREATE INDEX unfinished ON games (started) WHERE seconds IS NULL;
