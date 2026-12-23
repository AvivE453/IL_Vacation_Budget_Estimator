-- The dates of the flight each saved total is for, which may be near the ones
-- searched rather than exactly them. A search run again compares its totals to
-- these, and a total for other dates isn't the same trip getting cheaper.
-- NULL on results saved before this: they can't be compared.
ALTER TABLE search_results
    ADD COLUMN flight_out_date DATE,
    ADD COLUMN flight_return_date DATE;
