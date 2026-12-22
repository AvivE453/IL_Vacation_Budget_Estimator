-- The one destination a search was for. NULL for a search of every
-- destination, which is what all searches saved before this were.
ALTER TABLE search_queries
    ADD COLUMN destination_id INTEGER REFERENCES destinations(destination_id);
