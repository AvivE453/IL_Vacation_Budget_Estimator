import psycopg2.extras

# Travelpayouts' prices_for_dates is a cache of real-user searches, not an
# exact-date lookup - it rarely has data for the exact dates requested. So
# the nearest observed date pair within this many days is used instead of an
# exact match. beyond that, it's treated as missing data.
MAX_DATE_DRIFT_DAYS = 4

# A destination's date grid spans this many days either side of the requested
# departure and return dates: 7 x 7 date pairs.
DATE_GRID_DAYS = 3

# The flights a trip can use, shared by estimate_all_tiers,
# get_collected_flight_options and get_date_grid so the ranking, the
# destination view and its date grid agree. For each destination, within
# max_drift days of the requested dates (MAX_DATE_DRIFT_DAYS; DATE_GRID_DAYS
# for the grid) and not already departed:
#   1. each distinct flight (airline, stops each way, times) once, at the price
#      seen most recently - an older price for the same flight is outdated. Those
#      don't pin down one offer (the same times can come with another
#      connection or fare), so on the same seen-on day the cheapest wins;
#   2. only the flights seen on the newest seen-on day for the same trip -
#      the newer price wins even when pricier. The collector gets only the
#      cheapest flight per date pair, so a newer, pricier one there most
#      likely means the cheaper one is gone (decided 2026-10-12: newer over
#      cheaper). Measured from that newest price, not from today: a
#      failed collection run isn't retried, and a quiet fortnight must not
#      empty every result.
# The first two then pick the nearest dates and, among those, the cheapest; the
# grid takes the cheapest of each date pair.
_FRESH_FLIGHTS_CTES = """
    flight_candidates AS (
        SELECT f.*,
               ABS(f.depart_date - %(depart_date)s) + ABS(f.return_date - %(return_date)s) AS date_drift
        FROM flight_price_observations AS f
        WHERE f.origin_iata = %(origin_iata)s
          -- Sargable BETWEEN so idx_flight_obs_depart_date can narrow this
          -- scan; return_date isn't indexed.
          AND f.depart_date BETWEEN %(depart_date)s - %(max_drift)s AND %(depart_date)s + %(max_drift)s
          AND ABS(f.return_date - %(return_date)s) <= %(max_drift)s
          -- The window can reach back past now. In Israel's time, like depart_time: the database
          -- runs on UTC. A flight with no time on file counts until its day ends.
          AND f.depart_date + COALESCE(f.depart_time, '24:00') > now() AT TIME ZONE 'Asia/Jerusalem'
    ),
    latest_per_flight AS (
        SELECT DISTINCT ON (destination_id, depart_date, return_date,
                            airline_code, number_of_stops, return_stops, depart_time, return_time)
               *,
               MAX(price_seen_on) OVER (PARTITION BY destination_id, depart_date, return_date) AS trip_newest_seen_on
        FROM flight_candidates
        -- Same flight seen on the same day at two prices: two offers (a
        -- different connection or fare), not a price change - the cheaper one.
        ORDER BY destination_id, depart_date, return_date,
                 airline_code, number_of_stops, return_stops, depart_time, return_time,
                 price_seen_on DESC, price_amount_usd
    ),
    fresh_flights AS (
        SELECT *
        FROM latest_per_flight
        WHERE price_seen_on = trip_newest_seen_on
    )
"""


def _fresh_flights_params(origin_iata, depart_date, return_date):
    return {
        "origin_iata": origin_iata,
        "depart_date": depart_date,
        "return_date": return_date,
        "max_drift": MAX_DATE_DRIFT_DAYS,
    }


def list_origin_airports(cur):
    cur.execute(
        """
        SELECT a.iata_code, a.airport_name, a.city_name
        FROM airports AS a
        WHERE a.country_code = 'IL'
        ORDER BY a.iata_code
        """
    )
    return cur.fetchall()


HOTEL_TIERS = ("budget", "average", "luxury")


# Ranks every active destination by the whole party's cost, for every hotel
# tier from one query: {tier: (estimates, has_missing_data)}. Each tier gets
# its own verdicts below, since its price decides all of them.
#
# - Hotel nights come from the matched flight, not the request: the nearest
#   dates don't keep the trip's length, and one total must describe one trip.
# - If any destination matched the dates exactly, only exact matches are
#   kept, otherwise everyone's nearest dates - never a mix, because a real
#   price next to one for other dates reads as comparable when it isn't.
# - A tier price a city doesn't have (too few hotels to split) is missing
#   data, not the average in disguise.
# - has_missing_data is True only when NOT ONE destination has both a flight
#   and a hotel: it tells "no data for these dates" apart from "the budget or
#   the exact-date rule excluded them all". "Some destination lacks data"
#   would be true on almost every search with ~100 destinations.
#
# Flight prices are per passenger (Travelpayouts), hotel prices per room for
# two adults (SerpApi's default occupancy - the collector doesn't set one).
def estimate_all_tiers(cur, origin_iata, depart_date, return_date, budget_amount_usd=None, travelers=1, rooms=1):
    rows = _priced_candidates(cur, origin_iata, depart_date, return_date, travelers, rooms)
    return {
        tier: _apply_estimate_rules(
            [r for r in rows if r["hotel_tier"] == tier], depart_date, return_date, budget_amount_usd
        )
        for tier in HOTEL_TIERS
    }


# One row per active destination per hotel tier, cheapest first.
#
# WITH (CTEs) for readability over nested subqueries: since Postgres 12 a CTE
# used once is inlined, so it costs nothing. tiers, used twice, is computed
# once - three rows.
#
# LEFT JOIN, not JOIN, in the scored CTE below: a destination with no
# matching flight/hotel must still appear (as NULL) so flight_data_missing/
# hotel_data_missing can actually be computed for it. Filtering on those
# flags (and on budget) happens in Python (_apply_estimate_rules), not in
# this SQL, precisely so the missing-data rows survive long enough to be counted.
def _priced_candidates(cur, origin_iata, depart_date, return_date, travelers, rooms):
    cur.execute(
        f"""
        WITH {_FRESH_FLIGHTS_CTES},
        latest_flight AS (
            SELECT DISTINCT ON (destination_id)
                destination_id, price_amount_usd AS flight_total_usd,
                depart_date AS flight_out_date, return_date AS flight_return_date,
                depart_time AS flight_out_time, return_time AS flight_return_time,
                airline_code, price_seen_on AS flight_seen_on
            FROM fresh_flights
            -- The nearest dates; among their flights, the cheapest. observation_id
            -- is unique, so a tie (two airlines, same price) always breaks the same
            -- way here and in get_collected_flight_options.
            ORDER BY destination_id, date_drift, price_amount_usd,
                     price_seen_on DESC, observation_id DESC
        ),
        tiers AS (
            SELECT unnest(%(hotel_tiers)s::text[]) AS hotel_tier
        ),
        hotel_pick AS (
            SELECT
                hp.destination_id,
                t.hotel_tier,
                CASE t.hotel_tier
                    WHEN 'budget' THEN hp.avg_price_budget_tier_usd
                    WHEN 'luxury' THEN hp.avg_price_luxury_tier_usd
                    ELSE hp.avg_price_per_night_usd
                END AS hotel_price_per_night_usd,
                CURRENT_DATE - hp.loaded_at::date AS hotel_price_age_days
            FROM hotel_prices AS hp
            CROSS JOIN tiers AS t
        ),
        scored AS (
            SELECT
                d.destination_id, d.city_name, d.city_name_he,
                t.hotel_tier,
                lf.flight_total_usd * %(travelers)s AS flight_total_usd,
                lf.flight_out_date,
                lf.flight_return_date,
                lf.flight_out_time,
                lf.flight_return_time,
                (lf.flight_return_date - lf.flight_out_date) AS matched_nights,
                lf.airline_code,
                al.airline_name,
                lf.flight_seen_on,
                hpk.hotel_price_age_days,
                hpk.hotel_price_per_night_usd,
                hpk.hotel_price_per_night_usd * (lf.flight_return_date - lf.flight_out_date) * %(rooms)s
                    AS hotel_total_usd,
                lf.flight_total_usd * %(travelers)s
                    + hpk.hotel_price_per_night_usd * (lf.flight_return_date - lf.flight_out_date) * %(rooms)s
                    AS total_estimate_usd,
                (lf.flight_total_usd IS NULL) AS flight_data_missing,
                (hpk.hotel_price_per_night_usd IS NULL) AS hotel_data_missing
            -- Every destination once per tier, so a city with no hotel price
            -- still shows up (as missing) under each tier.
            FROM destinations AS d
            CROSS JOIN tiers AS t
            LEFT JOIN latest_flight AS lf ON lf.destination_id = d.destination_id
            LEFT JOIN airlines AS al ON al.airline_code = lf.airline_code
            LEFT JOIN hotel_pick AS hpk
                ON hpk.destination_id = d.destination_id AND hpk.hotel_tier = t.hotel_tier
            WHERE d.is_active
        )
        SELECT *
        FROM scored
        ORDER BY total_estimate_usd ASC
        """,
        {
            **_fresh_flights_params(origin_iata, depart_date, return_date),
            "hotel_tiers": list(HOTEL_TIERS),
            "travelers": travelers,
            "rooms": rooms,
        },
    )
    return cur.fetchall()


# The Python half of the estimate rules, for one tier's rows.
def _apply_estimate_rules(rows, depart_date, return_date, budget_amount_usd):
    # The order is the point. has_missing_data is decided before the budget
    # filter, or every over-budget search would look like missing data. The
    # exact-date rule runs after it, or an exact match over budget would drop
    # the nearest-date trips within it and leave nothing.
    viable = [r for r in rows if not r["flight_data_missing"] and not r["hotel_data_missing"]]
    has_missing_data = len(viable) == 0
    if budget_amount_usd is not None:
        viable = [r for r in viable if r["total_estimate_usd"] <= budget_amount_usd]

    exact_matches = [
        r for r in viable
        if r["flight_out_date"] == depart_date and r["flight_return_date"] == return_date
    ]
    return (exact_matches if exact_matches else viable), has_missing_data


# Logs one search into search_queries; returns its id for insert_search_results.
def insert_search_query(
    cur, session_id, origin_iata, depart_date, return_date, budget_amount, budget_currency,
    hotel_tier="average", travelers=1, rooms=1, destination_id=None,
):
    cur.execute(
        """
        INSERT INTO search_queries
            (session_id, origin_iata, depart_date, return_date,
             budget_amount, budget_currency, hotel_tier, travelers, rooms, destination_id)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        RETURNING search_query_id
        """,
        (
            session_id, origin_iata, depart_date, return_date,
            budget_amount, budget_currency, hotel_tier, travelers, rooms, destination_id,
        ),
    )
    return cur.fetchone()["search_query_id"]


# Logs one search_results row per destination estimate, its total frozen as
# it was at search time.
def insert_search_results(cur, search_query_id, estimates):
    rows = [
        (
            search_query_id, e["destination_id"], e["total_estimate_usd"],
            e["flight_out_date"], e["flight_return_date"],
        )
        for e in estimates
    ]
    # One multi-row INSERT for every destination instead of one per row.
    psycopg2.extras.execute_values(
        cur,
        """
        INSERT INTO search_results
            (search_query_id, destination_id, estimated_total_usd, flight_out_date, flight_return_date)
        VALUES %s
        """,
        rows,
    )


# What this same search found the last time this browser ran it on an earlier
# day (Israel's); no rows when it didn't, or when that run found nothing. Not
# simply the last run: running it twice in a row would compare it to itself.
def get_previous_results(
    cur, session_id, origin_iata, depart_date, return_date, budget_amount, budget_currency,
    hotel_tier, travelers, rooms,
):
    cur.execute(
        """
        WITH previous_run AS (
            SELECT search_query_id, created_at
            FROM search_queries
            WHERE session_id = %s AND origin_iata = %s AND depart_date = %s AND return_date = %s
              AND budget_amount = %s::numeric(10,2)  -- rounded as it was when saved
              AND budget_currency = %s AND hotel_tier = %s AND travelers = %s AND rooms = %s
              AND destination_id IS NULL
              AND (created_at AT TIME ZONE 'Asia/Jerusalem')::date < (now() AT TIME ZONE 'Asia/Jerusalem')::date
            ORDER BY created_at DESC
            LIMIT 1
        )
        SELECT pr.created_at, sr.destination_id, sr.estimated_total_usd, sr.flight_out_date, sr.flight_return_date
        FROM previous_run AS pr
        JOIN search_results AS sr ON sr.search_query_id = pr.search_query_id
        """,
        (
            session_id, origin_iata, depart_date, return_date,
            budget_amount, budget_currency, hotel_tier, travelers, rooms,
        ),
    )
    return cur.fetchall()


# Scoped to one anonymous browser session - there are no user accounts,
# so this is the only thing that keeps /history from mixing every visitor's
# searches together. A search run again counts once, as last run. Each comes
# with how many results it saved and the cheapest of them (NULLs when it saved none),
# and the destination it was for (NULL when it was for all of them).
def get_recent_searches(cur, session_id, limit=20):
    cur.execute(
        """
        WITH last_runs AS (
            SELECT DISTINCT ON (origin_iata, depart_date, return_date, budget_amount, budget_currency,
                                hotel_tier, travelers, rooms, destination_id)
                   search_query_id, origin_iata, depart_date, return_date, budget_amount, budget_currency,
                   hotel_tier, travelers, rooms, destination_id, created_at
            FROM search_queries
            WHERE session_id = %s
            ORDER BY origin_iata, depart_date, return_date, budget_amount, budget_currency,
                     hotel_tier, travelers, rooms, destination_id, created_at DESC
        )
        SELECT lr.*, COALESCE(best.result_count, 0) AS result_count,
               best.city_name, best.city_name_he, best.iata_code, best.estimated_total_usd,
               CASE WHEN lr.destination_id IS NOT NULL THEN json_build_object(
                   'destination_id', wanted.destination_id, 'iata_code', wanted.iata_code,
                   'city_name', wanted.city_name, 'city_name_he', wanted.city_name_he,
                   'country_name', c.country_name, 'country_name_he', c.country_name_he
               ) END AS destination
        FROM last_runs AS lr
        LEFT JOIN destinations AS wanted ON wanted.destination_id = lr.destination_id
        LEFT JOIN airports AS a ON a.iata_code = wanted.iata_code
        LEFT JOIN countries AS c ON c.country_code = a.country_code
        LEFT JOIN LATERAL (
            SELECT d.city_name, d.city_name_he, d.iata_code, sr.estimated_total_usd,
                   COUNT(*) OVER () AS result_count  -- counted before the LIMIT
            FROM search_results AS sr
            JOIN destinations AS d ON d.destination_id = sr.destination_id
            WHERE sr.search_query_id = lr.search_query_id
            ORDER BY sr.estimated_total_usd, d.city_name
            LIMIT 1
        ) AS best ON TRUE
        ORDER BY lr.created_at DESC
        LIMIT %s
        """,
        (session_id, limit),
    )
    return cur.fetchall()


def list_active_destinations(cur):
    cur.execute(
        """
        SELECT d.destination_id, d.city_name, c.country_name, d.city_name_he, c.country_name_he, d.iata_code
        FROM destinations AS d
        JOIN airports AS a ON a.iata_code = d.iata_code
        JOIN countries AS c ON c.country_code = a.country_code
        WHERE d.is_active
        ORDER BY d.city_name
        """
    )
    return cur.fetchall()


# One active destination with its hotel prices per tier (NULL when not on
# file), or None if there's no such active destination.
def get_destination(cur, destination_id):
    cur.execute(
        """
        SELECT d.destination_id, d.city_name, c.country_name, d.city_name_he, c.country_name_he, d.iata_code,
               hp.avg_price_budget_tier_usd AS hotel_budget_per_night_usd,
               hp.avg_price_per_night_usd AS hotel_average_per_night_usd,
               hp.avg_price_luxury_tier_usd AS hotel_luxury_per_night_usd,
               CURRENT_DATE - hp.loaded_at::date AS hotel_price_age_days
        FROM destinations AS d
        JOIN airports AS a ON a.iata_code = d.iata_code
        JOIN countries AS c ON c.country_code = a.country_code
        LEFT JOIN hotel_prices AS hp ON hp.destination_id = d.destination_id
        WHERE d.destination_id = %s
          AND d.is_active
        """,
        (destination_id,),
    )
    return cur.fetchone()


# The collected flight options for one destination on the date pair nearest
# the request, cheapest first - the same flights, by the same rules, that
# estimate_all_tiers chooses from, so its pick is the first row here.
# Empty beyond MAX_DATE_DRIFT_DAYS.
def get_collected_flight_options(cur, origin_iata, destination_id, depart_date, return_date):
    cur.execute(
        f"""
        WITH {_FRESH_FLIGHTS_CTES},
        destination_flights AS (
            SELECT *
            FROM fresh_flights
            WHERE destination_id = %(destination_id)s
        ),
        nearest_pair AS (
            SELECT depart_date, return_date
            FROM destination_flights
            ORDER BY date_drift, price_amount_usd, price_seen_on DESC, observation_id DESC
            LIMIT 1
        )
        SELECT df.depart_date, df.return_date, df.airline_code, al.airline_name, df.number_of_stops,
               df.return_stops, df.depart_time, df.return_time, df.price_amount_usd, df.price_seen_on
        FROM destination_flights AS df
        JOIN nearest_pair AS n ON n.depart_date = df.depart_date AND n.return_date = df.return_date
        LEFT JOIN airlines AS al ON al.airline_code = df.airline_code
        ORDER BY df.price_amount_usd, df.price_seen_on DESC, df.observation_id DESC
        """,
        {**_fresh_flights_params(origin_iata, depart_date, return_date), "destination_id": destination_id},
    )
    return cur.fetchall()


# The cheapest flight for every date pair within `days` of the requested
# dates, for one destination, by the same freshness rules as the ranking - so
# the cell at the requested dates is the flight an exact-match estimate picks.
# Only pairs with a flight on file: an absent pair is missing data.
def get_date_grid(cur, origin_iata, destination_id, depart_date, return_date, days=DATE_GRID_DAYS):
    cur.execute(
        f"""
        WITH {_FRESH_FLIGHTS_CTES}
        SELECT depart_date, return_date, MIN(price_amount_usd) AS flight_price_usd
        FROM fresh_flights
        WHERE destination_id = %(destination_id)s
        GROUP BY depart_date, return_date
        ORDER BY depart_date, return_date
        """,
        {
            **_fresh_flights_params(origin_iata, depart_date, return_date),
            # The grid's span replaces the ranking's drift window.
            "max_drift": days,
            "destination_id": destination_id,
        },
    )
    return cur.fetchall()


# Every option a live destination view returned, as new observations. Same
# skip-what's-stored rule as the collector (uq_flight_obs), so showing the
# same trip again adds nothing - and, like the collector, an option without
# price_seen_on isn't stored (the column is NOT NULL). Returns how many rows were new.
def insert_live_flight_observations(cur, destination_id, origin_iata, destination_iata, options):
    rows = [
        (
            destination_id, origin_iata, destination_iata, o["depart_date"], o["return_date"],
            o["depart_time"], o["return_time"], o["price_usd"], o["price_usd"],
            o["outbound_stops"], o["return_stops"], o["airline_code"], o["price_seen_on"],
        )
        for o in options
        if o["price_seen_on"] is not None
    ]
    if not rows:
        return 0
    # One statement for all rows: execute_values otherwise pages by 100, and
    # rowcount would then cover only the last page.
    psycopg2.extras.execute_values(
        cur,
        """
        INSERT INTO flight_price_observations
            (destination_id, origin_iata, destination_iata, depart_date, return_date,
             depart_time, return_time, price_amount, price_amount_usd,
             number_of_stops, return_stops, airline_code, price_seen_on, currency_code, source)
        VALUES %s
        ON CONFLICT DO NOTHING
        """,
        rows,
        template="(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 'USD', 'live_search')",
        page_size=len(rows),
    )
    return cur.rowcount


def get_airline_names(cur, airline_codes):
    cur.execute(
        "SELECT airline_code, airline_name FROM airlines WHERE airline_code = ANY(%s)",
        (list(airline_codes),),
    )
    return {r["airline_code"]: r["airline_name"] for r in cur.fetchall()}


# Every active destination, including those with nothing collected: the page
# exists to show the gaps.
def get_data_quality_report(cur):
    cur.execute(
        """
        SELECT
            d.city_name, c.country_name, d.city_name_he, c.country_name_he,
            (SELECT COUNT(*)
             FROM flight_price_observations AS f
             WHERE f.destination_id = d.destination_id) AS flight_obs_count,
            hp.sample_size AS hotel_sample_size,
            -- hotel_prices is one refreshed snapshot per city, not a time
            -- series, so its age is the only sign of how stale a price is.
            CURRENT_DATE - hp.loaded_at::date AS hotel_price_age_days
        FROM destinations AS d
        JOIN airports AS a ON a.iata_code = d.iata_code
        JOIN countries AS c ON c.country_code = a.country_code
        LEFT JOIN hotel_prices AS hp ON hp.destination_id = d.destination_id
        WHERE d.is_active
        -- In the order the Hebrew page shows them; Unicode puts Hebrew letters in alphabetical order.
        ORDER BY COALESCE(d.city_name_he, d.city_name)
        """
    )
    return cur.fetchall()


# The collector's rows and those stored from users' destination views are
# counted apart: only the first is collection; the second grows with use.
def get_collection_volume(cur):
    cur.execute(
        """
        SELECT observed_at::date AS day,
               COUNT(*) FILTER (WHERE source = 'collector') AS observations_collected,
               COUNT(*) FILTER (WHERE source = 'live_search') AS observations_from_searches
        FROM flight_price_observations
        GROUP BY 1
        ORDER BY 1
        """
    )
    return cur.fetchall()
