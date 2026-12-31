-- Scores are now penguins popped, not time survived. Games from before that never counted them.
DELETE FROM games;
ALTER TABLE games ADD COLUMN popped INTEGER; -- the score, or NULL until the game ends
DROP INDEX best;
CREATE INDEX best ON games (popped DESC, date);
