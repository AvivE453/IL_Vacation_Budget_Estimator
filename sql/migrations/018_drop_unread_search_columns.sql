-- Saved with each search but never read: the history and the comparison to a
-- search's previous run use only the total and the flight's dates. The code
-- stopped writing them in the deploy before this one, so nothing running
-- during this deploy names them.
ALTER TABLE search_queries DROP COLUMN exact_dates_only;

ALTER TABLE search_results
    DROP COLUMN estimated_flight_usd,
    DROP COLUMN estimated_hotel_usd,
    DROP COLUMN airline_code;
