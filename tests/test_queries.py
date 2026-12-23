# The app's read queries, checked for exact values against rows each test
# inserts itself into the seeded test database (see conftest.py).

import datetime

from app.queries import (
    get_collected_flight_options,
    get_collection_volume,
    get_data_quality_report,
    get_date_grid,
    list_origin_airports,
)
from tests.factories import add_flight, add_hotel, count_active_destinations

DEPART = datetime.date(2030, 6, 1)
RETURN = datetime.date(2030, 6, 8)


def test_list_origin_airports_returns_only_israeli_airports(cur):
    rows = list_origin_airports(cur)

    assert [r["iata_code"] for r in rows] == ["TLV"]


def test_data_quality_report_counts_per_destination(cur):
    for day in range(3):
        add_flight(cur, "BCN", DEPART + datetime.timedelta(days=day), RETURN, price_usd=300)
    add_hotel(cur, "BCN", avg_usd=150, sample_size=25)

    rows = {r["city_name"]: r for r in get_data_quality_report(cur)}

    assert len(rows) == count_active_destinations(cur)
    assert rows["Barcelona"]["country_name"] == "Spain"
    assert rows["Barcelona"]["flight_obs_count"] == 3
    assert rows["Barcelona"]["hotel_sample_size"] == 25
    # A destination with nothing collected still appears, with its gaps visible.
    assert rows["Madrid"]["flight_obs_count"] == 0
    assert rows["Madrid"]["hotel_sample_size"] is None


def test_data_quality_report_shows_hotel_price_age_in_days(cur):
    add_hotel(cur, "BCN", avg_usd=150)
    cur.execute("UPDATE hotel_prices SET loaded_at = now() - interval '10 days'")

    rows = {r["city_name"]: r for r in get_data_quality_report(cur)}

    assert rows["Barcelona"]["hotel_price_age_days"] == 10
    assert rows["Madrid"]["hotel_price_age_days"] is None


def test_collection_volume_groups_by_observation_day(cur):
    day1 = datetime.datetime(2030, 1, 1, 12, tzinfo=datetime.UTC)
    day2 = datetime.datetime(2030, 1, 2, 12, tzinfo=datetime.UTC)
    add_flight(cur, "BCN", DEPART, RETURN, price_usd=300, observed_at=day1)
    add_flight(cur, "MAD", DEPART, RETURN, price_usd=250, observed_at=day1)
    add_flight(cur, "BCN", DEPART, RETURN, price_usd=310, observed_at=day2)

    rows = get_collection_volume(cur)

    assert [(r["day"], r["observations_collected"]) for r in rows] == [
        (day1.date(), 2),
        (day2.date(), 1),
    ]


def barcelona_id(cur):
    cur.execute("SELECT destination_id FROM destinations WHERE iata_code = 'BCN'")
    return cur.fetchone()["destination_id"]


def test_date_grid_uses_the_rankings_freshness_rule(cur):
    # The same flight seen twice: only its latest price counts, even though the older one is cheaper.
    add_flight(cur, "BCN", DEPART, RETURN, price_usd=200, airline_code="IZ", price_seen_on=datetime.date(2030, 5, 1))
    add_flight(cur, "BCN", DEPART, RETURN, price_usd=260, airline_code="IZ", price_seen_on=datetime.date(2030, 5, 3))
    # Another flight on the same trip, cheaper but seen before the newest price: superseded.
    add_flight(cur, "BCN", DEPART, RETURN, price_usd=150, airline_code="W4", price_seen_on=datetime.date(2030, 5, 2))
    # A different date pair keeps its own newest price.
    add_flight(cur, "BCN", DEPART, RETURN - datetime.timedelta(days=1), price_usd=180,
               price_seen_on=datetime.date(2030, 4, 1))

    rows = get_date_grid(cur, "TLV", barcelona_id(cur), DEPART, RETURN)

    assert [(r["depart_date"], r["return_date"], float(r["flight_price_usd"])) for r in rows] == [
        (DEPART, RETURN - datetime.timedelta(days=1), 180.0),
        (DEPART, RETURN, 260.0),
    ]


def test_flights_that_differ_only_in_stops_on_the_way_back_are_both_options(cur):
    seen = datetime.date(2030, 5, 1)
    add_flight(cur, "BCN", DEPART, RETURN, price_usd=300, airline_code="LY", number_of_stops=0, return_stops=0,
               price_seen_on=seen)
    add_flight(cur, "BCN", DEPART, RETURN, price_usd=250, airline_code="LY", number_of_stops=0, return_stops=1,
               price_seen_on=seen)

    rows = get_collected_flight_options(cur, "TLV", barcelona_id(cur), DEPART, RETURN)

    assert [(r["return_stops"], float(r["price_amount_usd"])) for r in rows] == [(1, 250.0), (0, 300.0)]


# The frontend is in Hebrew: every seeded city and country needs its Hebrew
# name (sql/seed/*.csv), or it shows up in English among the Hebrew ones.
def test_every_destination_and_country_has_a_hebrew_name(cur):
    cur.execute(
        """
        SELECT d.city_name, c.country_name
        FROM destinations AS d
        JOIN airports AS a ON a.iata_code = d.iata_code
        JOIN countries AS c ON c.country_code = a.country_code
        WHERE d.city_name_he IS NULL OR c.country_name_he IS NULL
        """
    )
    assert cur.fetchall() == []
