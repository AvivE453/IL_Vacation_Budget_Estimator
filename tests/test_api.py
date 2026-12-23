# FastAPI routes, driven through its TestClient. The db_cursor dependency is
# overridden with the test's own cursor, so everything a route reads and
# writes stays inside the test's rolled-back transaction.
#
# These check the JSON contract React relies on - field names, types, and how
# gaps look - and the SQL of saved searches, of the comparison to a previous
# one and of storing live flights, which is checked only here. The estimate's
# SQL is checked in test_estimate.py; the date grid's, the collected flights'
# and the data-quality page's in test_queries.py.

import datetime
from contextlib import contextmanager

import psycopg2
import pytest
from fastapi.testclient import TestClient

from api import deps as deps_module
from api.deps import db_cursor
from api.main import app
from app import live_flights as live_flights_module
from app import trip as trip_module
from app.db import PoolExhausted
from app.queries import estimate_all_tiers, get_collected_flight_options
from tests.factories import (
    add_airline,
    add_exchange_rate,
    add_flight,
    add_hotel,
    add_saved_search,
    count_active_destinations,
)

DEPART = datetime.date(2030, 6, 1)
RETURN = datetime.date(2030, 6, 8)


# No test here reaches the real Travelpayouts: the live call fails unless a
# test hands it an answer through `live`.
@pytest.fixture(autouse=True)
def live(monkeypatch):
    answer = {"options": None}
    monkeypatch.setattr(trip_module, "fetch_live_flight_options", lambda *args: answer["options"])
    # Switched on whatever .env says, so a None answer reads as a failure.
    monkeypatch.setattr(live_flights_module, "LIVE_FLIGHT_SEARCH", True)
    return answer


@pytest.fixture()
def client(cur):
    app.dependency_overrides[db_cursor] = lambda: cur
    yield TestClient(app)
    app.dependency_overrides.clear()


def test_health_reports_ok(client):
    response = client.get("/api/v1/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_busy_database_is_503_not_500(client):
    def no_free_connection():
        raise PoolExhausted("no free database connection")

    app.dependency_overrides[db_cursor] = no_free_connection
    response = client.get("/api/v1/health")

    assert response.status_code == 503
    assert response.headers["Retry-After"] == "1"


# get_cursor commits when the route is done. If that ran after the answer was
# sent, a search that was never saved would have been reported as saved.
def test_a_failed_commit_is_a_500_not_a_200(cur, monkeypatch):
    @contextmanager
    def cursor_that_fails_to_commit():
        yield cur
        raise psycopg2.OperationalError("server closed the connection")

    monkeypatch.setattr(deps_module, "get_cursor", cursor_that_fails_to_commit)

    response = TestClient(app, raise_server_exceptions=False).get("/api/v1/health")

    assert response.status_code == 500


def test_origins_lists_israeli_airports(client):
    response = client.get("/api/v1/origins")

    assert response.status_code == 200
    assert response.json() == [{"iata_code": "TLV", "airport_name": "Ben Gurion Airport", "city_name": "Tel Aviv"}]


def test_data_quality_shows_coverage_and_gaps(client, cur):
    add_flight(cur, "BCN", DEPART, RETURN, price_usd=300)
    add_hotel(cur, "BCN", avg_usd=150, sample_size=25)

    response = client.get("/api/v1/data-quality")

    assert response.status_code == 200
    coverage = {row["city_name"]: row for row in response.json()["coverage"]}
    assert coverage["Barcelona"] == {
        "city_name": "Barcelona",
        "country_name": "Spain",
        "city_name_he": "ברצלונה",
        "country_name_he": "ספרד",
        "flight_obs_count": 1,
        "hotel_sample_size": 25,
        "hotel_price_age_days": 0,
    }
    # Nothing collected: still listed, with the missing hotel data as null.
    assert coverage["Madrid"]["flight_obs_count"] == 0
    assert coverage["Madrid"]["hotel_sample_size"] is None
    assert coverage["Madrid"]["hotel_price_age_days"] is None


def test_data_quality_collection_volume_is_per_day(client, cur):
    observed = datetime.datetime(2030, 1, 1, 12, tzinfo=datetime.UTC)
    add_flight(cur, "BCN", DEPART, RETURN, price_usd=300, observed_at=observed)
    add_flight(cur, "MAD", DEPART, RETURN, price_usd=250, observed_at=observed)

    response = client.get("/api/v1/data-quality")

    assert response.json()["collection_volume"] == [
        {"day": "2030-01-01", "observations_collected": 2, "observations_from_searches": 0}
    ]


# --- POST /api/v1/estimates --------------------------------------------------


def search_body(**overrides):
    return {
        "origin_iata": "TLV",
        "depart_date": DEPART.isoformat(),
        "return_date": RETURN.isoformat(),
        "budget_amount": 5000,
        "budget_currency": "ILS",
        "hotel_tier": "average",
        **overrides,
    }


def test_estimate_returns_all_three_tiers_in_the_budget_currency(client, cur):
    add_exchange_rate(cur, "ILS", 0.25)
    add_flight(cur, "BCN", DEPART, RETURN, price_usd=300, airline_code="IZ", price_seen_on=datetime.date(2030, 5, 20))
    add_hotel(cur, "BCN", avg_usd=100, budget_usd=60, luxury_usd=250)

    response = client.post("/api/v1/estimates", json=search_body())

    assert response.status_code == 200
    body = response.json()
    assert body["currency"] == "ILS"
    assert body["budget_amount"] == 5000
    assert set(body["tiers"]) == {"budget", "average", "luxury"}
    budget_tier = body["tiers"]["budget"]
    assert budget_tier["exact_dates_only"] is True
    assert budget_tier["has_missing_data"] is False
    assert budget_tier["destinations"] == [
        {
            "destination_id": budget_tier["destinations"][0]["destination_id"],
            "city_name": "Barcelona",
            "city_name_he": "ברצלונה",
            "airline_code": "IZ",
            "airline_name": None,
            "flight_out_date": "2030-06-01",
            "flight_return_date": "2030-06-08",
            "matched_nights": 7,
            "flight_total_amount": 1200.0,  # $300 at 0.25 USD per ILS; one traveler, the default
            "hotel_total_amount": 1680.0,  # 7 * $60
            "total_estimate_amount": 2880.0,
            "flight_seen_on": "2030-05-20",
            "hotel_price_age_days": 0,
            "previous_total_amount": None,  # this browser's first search
            "is_new": False,
        }
    ]
    # Luxury: 300 + 7 * 250 = $2050 = 8200 ILS, over the 5000 ILS budget.
    assert body["tiers"]["luxury"] == {"exact_dates_only": False, "has_missing_data": False, "destinations": []}


def test_a_search_without_a_rate_is_unfiltered_in_usd_and_saves_no_results(client, cur):
    add_flight(cur, "BCN", DEPART, RETURN, price_usd=300)
    add_hotel(cur, "BCN", avg_usd=100)

    body = client.post("/api/v1/estimates", json=search_body(budget_amount=10, budget_currency="EUR")).json()

    assert (body["currency"], body["budget_amount"]) == ("USD", None)
    assert [d["total_estimate_amount"] for d in body["tiers"]["average"]["destinations"]] == [1000]
    cur.execute("SELECT COUNT(*) AS n FROM search_results WHERE search_query_id = %s", (body["search_id"],))
    assert cur.fetchone()["n"] == 0


# Each traveler needs a seat; the rooms are shared. Barcelona: $300 a seat,
# $100 a room-night, 7 nights.
@pytest.mark.parametrize(
    ("travelers", "rooms", "flights", "hotel"),
    [(1, 1, 300, 700), (2, 1, 600, 700), (4, 1, 1200, 700), (4, 2, 1200, 1400)],
    ids=["alone", "couple", "family-one-room", "two-couples"],
)
def test_estimate_prices_the_whole_party(client, cur, travelers, rooms, flights, hotel):
    add_flight(cur, "BCN", DEPART, RETURN, price_usd=300)
    add_hotel(cur, "BCN", avg_usd=100)

    response = client.post(
        "/api/v1/estimates", json=search_body(budget_currency="USD", travelers=travelers, rooms=rooms)
    )

    barcelona = response.json()["tiers"]["average"]["destinations"][0]
    assert (barcelona["flight_total_amount"], barcelona["hotel_total_amount"]) == (flights, hotel)
    assert barcelona["total_estimate_amount"] == flights + hotel


def test_the_budget_is_for_the_whole_party_and_saved_with_it(client, cur):
    add_flight(cur, "BCN", DEPART, RETURN, price_usd=300)
    add_hotel(cur, "BCN", avg_usd=100)
    # $1500: a couple's $1300 fits; two couples' $2600 doesn't.
    couple = client.post("/api/v1/estimates", json=search_body(budget_amount=1500, budget_currency="USD", travelers=2))
    two_couples = client.post(
        "/api/v1/estimates", json=search_body(budget_amount=1500, budget_currency="USD", travelers=4, rooms=2)
    )

    assert len(couple.json()["tiers"]["average"]["destinations"]) == 1
    assert two_couples.json()["tiers"]["average"]["destinations"] == []
    saved = {s["search_id"]: s for s in client.get("/api/v1/searches").json()}[couple.json()["search_id"]]
    assert (saved["travelers"], saved["rooms"]) == (2, 1)
    assert saved["cheapest"]["estimated_total_amount"] == 1300


def test_estimate_shows_how_fresh_each_price_is(client, cur):
    add_flight(cur, "BCN", DEPART, RETURN, price_usd=300, price_seen_on=datetime.date(2030, 5, 10))
    add_hotel(cur, "BCN", avg_usd=100)
    cur.execute("UPDATE hotel_prices SET loaded_at = now() - interval '12 days'")

    response = client.post("/api/v1/estimates", json=search_body(budget_currency="USD"))

    barcelona = response.json()["tiers"]["average"]["destinations"][0]
    assert barcelona["flight_seen_on"] == "2030-05-10"
    assert barcelona["hotel_price_age_days"] == 12


def test_estimate_saves_only_the_requested_tier_to_this_browsers_history(client, cur):
    add_flight(cur, "BCN", DEPART, RETURN, price_usd=300)
    add_flight(cur, "MAD", DEPART, RETURN, price_usd=300)
    add_hotel(cur, "BCN", avg_usd=100, budget_usd=60, luxury_usd=250)
    add_hotel(cur, "MAD", avg_usd=100, budget_usd=60, luxury_usd=None, sample_size=5)

    response = client.post("/api/v1/estimates", json=search_body(budget_currency="USD", hotel_tier="luxury"))

    cur.execute(
        "SELECT session_id, hotel_tier, (SELECT COUNT(*) FROM search_results WHERE search_query_id = %(id)s) AS saved"
        " FROM search_queries WHERE search_query_id = %(id)s",
        {"id": response.json()["search_id"]},
    )
    saved = cur.fetchone()
    assert saved["session_id"] == response.cookies["session_id"]
    assert saved["hotel_tier"] == "luxury"
    assert saved["saved"] == 1  # Madrid has no luxury price, so only Barcelona


# Runs a search, then moves it back in time, as if it were run then.
def searched_before(client, cur, ago="4 days", **overrides):
    response = client.post("/api/v1/estimates", json=search_body(**overrides))
    cur.execute(
        "UPDATE search_queries SET created_at = created_at - %s::interval WHERE search_query_id = %s",
        (ago, response.json()["search_id"]),
    )
    return response


# Each destination's city, previous total and whether it's new, in one tier of the answer.
def changes(response, tier="average"):
    return {
        d["city_name"]: (d["previous_total_amount"], d["is_new"])
        for d in response.json()["tiers"][tier]["destinations"]
    }


def test_a_search_run_again_is_compared_to_the_previous_one(client, cur):
    add_exchange_rate(cur, "ILS", 0.25)
    add_flight(cur, "BCN", DEPART, RETURN, price_usd=300, price_seen_on=datetime.date(2030, 5, 1))
    add_hotel(cur, "BCN", avg_usd=50, budget_usd=40)
    searched_before(client, cur)
    add_flight(cur, "BCN", DEPART, RETURN, price_usd=200, price_seen_on=datetime.date(2030, 5, 5))
    add_flight(cur, "MAD", DEPART, RETURN, price_usd=100)
    add_hotel(cur, "MAD", avg_usd=50, budget_usd=40)
    cur.execute("UPDATE exchange_rates SET usd_per_unit = 0.2 WHERE currency_code = 'ILS'")

    response = client.post("/api/v1/estimates", json=search_body())

    days = datetime.datetime.now(datetime.UTC) - datetime.datetime.fromisoformat(response.json()["previous_search_at"])
    assert days.days == 4
    # $300 + 7 * $50 = $650 then, at today's 0.2: 3250 ILS, not the 2600 shown then.
    assert changes(response) == {"Barcelona": (3250, False), "Madrid": (None, True)}
    # Only the requested tier was saved.
    assert changes(response, "budget") == {"Barcelona": (None, False), "Madrid": (None, False)}


def test_a_price_for_other_flight_dates_is_not_compared(client, cur):
    add_flight(cur, "BCN", DEPART, RETURN + datetime.timedelta(days=1), price_usd=300)
    add_hotel(cur, "BCN", avg_usd=100)
    searched_before(client, cur, budget_currency="USD")
    add_flight(cur, "BCN", DEPART, RETURN, price_usd=200)

    response = client.post("/api/v1/estimates", json=search_body(budget_currency="USD"))

    assert changes(response) == {"Barcelona": (None, False)}


def test_the_previous_search_is_the_last_one_of_an_earlier_day(client, cur):
    add_hotel(cur, "BCN", avg_usd=100)
    for price, seen_on, ago in [(300, 1, "9 days"), (400, 2, "4 days"), (500, 3, "0 days")]:
        add_flight(cur, "BCN", DEPART, RETURN, price_usd=price, price_seen_on=datetime.date(2030, 5, seen_on))
        searched_before(client, cur, ago=ago, budget_currency="USD")

    response = client.post("/api/v1/estimates", json=search_body(budget_currency="USD"))

    assert changes(response) == {"Barcelona": (1100, False)}  # $400 + 7 * $100


@pytest.mark.parametrize(("seconds_before_midnight", "compared"), [(0, False), (1, True)])
def test_a_day_ends_at_midnight_in_israel(client, cur, seconds_before_midnight, compared):
    add_flight(cur, "BCN", DEPART, RETURN, price_usd=300)
    add_hotel(cur, "BCN", avg_usd=100)
    earlier = searched_before(client, cur, budget_currency="USD")
    cur.execute(
        "UPDATE search_queries SET created_at ="
        " date_trunc('day', now(), 'Asia/Jerusalem') - %s * interval '1 second' WHERE search_query_id = %s",
        (seconds_before_midnight, earlier.json()["search_id"]),
    )

    response = client.post("/api/v1/estimates", json=search_body(budget_currency="USD"))

    assert (response.json()["previous_search_at"] is not None) is compared


# Any one of them makes it a different search.
@pytest.mark.parametrize("change", [
    "session_id = 'browser-b'", "origin_iata = 'BCN'", "depart_date = depart_date - 1",
    "return_date = return_date + 1", "budget_amount = 6000", "budget_currency = 'EUR'", "hotel_tier = 'luxury'",
    "travelers = 3", "rooms = 2",
    "destination_id = (SELECT destination_id FROM destinations WHERE iata_code = 'BCN')",
])
def test_a_different_search_is_not_the_previous_one(client, cur, change):
    add_flight(cur, "BCN", DEPART, RETURN, price_usd=300)
    add_hotel(cur, "BCN", avg_usd=100)
    earlier = searched_before(client, cur, budget_currency="USD", travelers=2)  # room for a second room
    cur.execute(
        f"UPDATE search_queries SET {change} WHERE search_query_id = %s", (earlier.json()["search_id"],)
    )

    response = client.post("/api/v1/estimates", json=search_body(budget_currency="USD", travelers=2))

    assert response.json()["previous_search_at"] is None
    assert changes(response) == {"Barcelona": (None, False)}


def test_searches_from_one_browser_share_a_session(client, cur):
    # TestClient sends back the cookies it received, like a browser.
    responses = [client.post("/api/v1/estimates", json=search_body(budget_currency="USD")) for _ in range(2)]
    ids = [r.json()["search_id"] for r in responses]

    cur.execute("SELECT DISTINCT session_id FROM search_queries WHERE search_query_id = ANY(%s)", (ids,))

    assert [r["session_id"] for r in cur.fetchall()] == [client.cookies["session_id"]]


@pytest.mark.parametrize(
    ("overrides", "field"),
    [
        ({"return_date": DEPART.isoformat()}, None),  # model-level check: same-day return
        ({"depart_date": "2030-13-01"}, "depart_date"),
        ({"budget_amount": 0}, "budget_amount"),
        ({"budget_amount": 0.001}, "budget_amount"),  # the column would round it to 0
        ({"budget_amount": 100_000_000}, "budget_amount"),
        ({"budget_amount": 99_999_999.999}, "budget_amount"),  # and this one up, past its limit
        ({"budget_amount": "abc"}, "budget_amount"),
        ({"budget_currency": "GBP"}, "budget_currency"),
        ({"hotel_tier": "premium"}, "hotel_tier"),
        ({"origin_iata": "XYZ"}, "origin_iata"),
        ({"origin_iata": "BCN"}, "origin_iata"),  # a real airport, but not one we depart from
        ({"travelers": 0}, "travelers"),
        ({"travelers": 10}, "travelers"),
        ({"travelers": 2, "rooms": 3}, None),  # model-level check: more rooms than people
    ],
)
def test_invalid_search_is_422_naming_the_field(client, overrides, field):
    response = client.post("/api/v1/estimates", json=search_body(**overrides))

    assert response.status_code == 422
    if field:
        assert [e["loc"] for e in response.json()["detail"]] == [["body", field]]


def test_missing_field_is_422(client):
    body = search_body()
    del body["depart_date"]

    response = client.post("/api/v1/estimates", json=body)

    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == ["body", "depart_date"]


# --- statement counts (no N+1 queries) ---------------------------------------


class CountingCursor:
    def __init__(self, cur):
        self._cur = cur
        self.executed = 0

    def execute(self, *args, **kwargs):
        self.executed += 1
        return self._cur.execute(*args, **kwargs)

    def __getattr__(self, name):
        return getattr(self._cur, name)


@pytest.fixture()
def counting(client, cur):
    counting_cursor = CountingCursor(cur)
    app.dependency_overrides[db_cursor] = lambda: counting_cursor
    return counting_cursor


def statements_for(counting, request):
    before = counting.executed
    response = request()
    assert response.status_code == 200
    return counting.executed - before


# One exchange-rate lookup per request and one INSERT per 100 saved results -
# not one of each per destination.
def test_estimate_statement_count_does_not_grow_with_destinations(client, cur, counting):
    add_exchange_rate(cur, "ILS", 0.27)

    def search():
        return client.post("/api/v1/estimates", json=search_body(budget_amount=100_000))

    add_flight(cur, "BCN", DEPART, RETURN, price_usd=300)
    add_hotel(cur, "BCN", avg_usd=100)
    with_one = statements_for(counting, search)

    for iata in ("MAD", "FCO"):
        add_flight(cur, iata, DEPART, RETURN, price_usd=300)
        add_hotel(cur, iata, avg_usd=100)
    with_three = statements_for(counting, search)

    assert with_one == with_three


# --- GET /api/v1/searches ----------------------------------------------------


def as_browser(client, session_id):
    client.cookies.set("session_id", session_id)


def test_search_list_shows_this_browsers_searches_newest_first(client, cur):
    add_exchange_rate(cur, "ILS", 0.25)
    older = add_saved_search(
        cur, "browser-a", ["BCN", "FCO", "MAD"], budget_currency="ILS", totals_usd=[900, 700, 800]
    )
    newer = add_saved_search(cur, "browser-a")
    add_saved_search(cur, "browser-b", budget_amount=6000)
    # One transaction means one now(), so give the older search an earlier time.
    cur.execute(
        "UPDATE search_queries SET created_at = created_at - interval '1 day' WHERE search_query_id = %s", (older,)
    )
    as_browser(client, "browser-a")

    searches = client.get("/api/v1/searches").json()

    assert [s["search_id"] for s in searches] == [newer, older]
    assert {k: v for k, v in searches[1].items() if k != "created_at"} == {
        "search_id": older,
        "origin_iata": "TLV",
        "depart_date": "2030-06-01",
        "return_date": "2030-06-08",
        "budget_amount": 5000.0,
        "budget_currency": "ILS",
        "hotel_tier": "average",
        "travelers": 1,
        "rooms": 1,
        "currency": "ILS",
        "destination": None,
        "result_count": 3,
        "cheapest": {
            "city_name": "Rome",
            "city_name_he": "רומא",
            "iata_code": "FCO",
            "estimated_total_amount": 2800.0,  # $700 at 0.25 USD per ILS
        },
    }


def test_search_list_includes_a_search_that_saved_nothing(client, cur):
    add_saved_search(cur, "browser-a", [])
    as_browser(client, "browser-a")

    [search] = client.get("/api/v1/searches").json()

    assert (search["result_count"], search["cheapest"]) == (0, None)


def destination_search(cur, iata_code="BCN", **overrides):
    cur.execute("SELECT destination_id FROM destinations WHERE iata_code = %s", (iata_code,))
    return {**search_body(**overrides), "destination_id": cur.fetchone()["destination_id"]}


def test_a_search_for_one_destination_is_listed_with_it(client, cur):
    body = destination_search(cur, budget_currency="EUR", hotel_tier="luxury", travelers=4, rooms=2)
    response = client.post("/api/v1/searches", json=body)

    assert response.status_code == 201
    [search] = client.get("/api/v1/searches").json()
    assert search["search_id"] == response.json()["search_id"]
    assert search["destination"] == {
        "destination_id": body["destination_id"],
        "iata_code": "BCN",
        "city_name": "Barcelona",
        "city_name_he": "ברצלונה",
        "country_name": "Spain",
        "country_name_he": "ספרד",
    }
    assert {k: search[k] for k in search_body()} == {k: body[k] for k in search_body()}
    assert (search["result_count"], search["cheapest"]) == (0, None)


@pytest.mark.parametrize("change, status", [
    ({"destination_id": 0}, 404), ({"origin_iata": "XXX"}, 422), ({"rooms": 5}, 422),
])
def test_a_search_for_one_destination_that_makes_no_sense_is_not_saved(client, cur, change, status):
    response = client.post("/api/v1/searches", json={**destination_search(cur, travelers=2), **change})

    assert response.status_code == status
    assert client.get("/api/v1/searches").json() == []


def test_search_list_statement_count_does_not_grow_with_searches(client, cur, counting):
    add_exchange_rate(cur, "ILS", 0.25)
    as_browser(client, "browser-a")
    add_saved_search(cur, "browser-a", budget_currency="ILS")
    with_one = statements_for(counting, lambda: client.get("/api/v1/searches"))
    add_saved_search(cur, "browser-a", budget_currency="ILS", budget_amount=6000)

    assert statements_for(counting, lambda: client.get("/api/v1/searches")) == with_one


def test_new_browser_has_no_searches_and_gets_a_session(client):
    response = client.get("/api/v1/searches")

    assert response.json() == []
    assert response.cookies["session_id"]


# Secure only behind HTTPS (SECURE_COOKIES=on): over local http a browser may
# drop a Secure cookie, and every request would start a new session.
@pytest.mark.parametrize("secure", [False, True])
def test_session_cookie_is_secure_only_when_configured(client, monkeypatch, secure):
    monkeypatch.setattr(deps_module, "SECURE_COOKIES", secure)

    response = client.get("/api/v1/searches")

    attributes = [part.strip().lower() for part in response.headers["set-cookie"].split(";")]
    assert ("secure" in attributes) is secure
    assert "httponly" in attributes


def test_search_list_without_a_rate_is_in_usd(client, cur):
    add_saved_search(cur, "browser-a", ["BCN"], budget_currency="GBP")
    as_browser(client, "browser-a")

    [search] = client.get("/api/v1/searches").json()

    assert (search["currency"], search["cheapest"]["estimated_total_amount"]) == ("USD", 1000.0)


def test_a_search_run_again_is_listed_once_as_last_run(client, cur):
    first_run = add_saved_search(cur, "browser-a", totals_usd=[900])
    cur.execute("UPDATE search_queries SET created_at = created_at - interval '2 days'")
    other_budget = add_saved_search(cur, "browser-a", budget_amount=6000)
    cur.execute(
        "UPDATE search_queries SET created_at = created_at - interval '1 day' WHERE search_query_id = %s",
        (other_budget,),
    )
    last_run = add_saved_search(cur, "browser-a", totals_usd=[700])
    as_browser(client, "browser-a")

    searches = client.get("/api/v1/searches").json()

    assert first_run not in [s["search_id"] for s in searches]
    assert [(s["search_id"], s["cheapest"]["estimated_total_amount"]) for s in searches] == [
        (last_run, 700.0),
        (other_budget, 1000.0),
    ]


# Any one of them makes it a different search.
@pytest.mark.parametrize("change", [
    "origin_iata = 'BCN'", "depart_date = depart_date - 1", "return_date = return_date + 1",
    "budget_amount = 6000", "budget_currency = 'EUR'", "hotel_tier = 'luxury'", "travelers = 3", "rooms = 2",
    "destination_id = (SELECT destination_id FROM destinations WHERE iata_code = 'BCN')",
])
def test_searches_that_differ_are_listed_apart(client, cur, change):
    add_saved_search(cur, "browser-a")
    other = add_saved_search(cur, "browser-a")
    cur.execute("UPDATE search_queries SET travelers = 2")  # leaves room for a second room
    cur.execute(f"UPDATE search_queries SET {change} WHERE search_query_id = %s", (other,))
    as_browser(client, "browser-a")

    assert len(client.get("/api/v1/searches").json()) == 2


# --- GET /api/v1/destinations ------------------------------------------------


def test_destinations_lists_every_active_destination(client, cur):
    destinations = client.get("/api/v1/destinations").json()

    assert len(destinations) == count_active_destinations(cur)
    barcelona = next(d for d in destinations if d["iata_code"] == "BCN")
    assert (barcelona["city_name"], barcelona["country_name"]) == ("Barcelona", "Spain")
    assert (barcelona["city_name_he"], barcelona["country_name_he"]) == ("ברצלונה", "ספרד")


# --- GET /api/v1/destinations/{id}/trip --------------------------------------


def barcelona_id(cur):
    cur.execute("SELECT destination_id FROM destinations WHERE iata_code = 'BCN'")
    return cur.fetchone()["destination_id"]


def trip(client, cur, **params):
    query = {"depart_date": DEPART.isoformat(), "return_date": RETURN.isoformat(), "currency": "USD", **params}
    return client.get(f"/api/v1/destinations/{barcelona_id(cur)}/trip", params=query)


def live_option(price, **overrides):
    return {
        "depart_date": DEPART,
        "return_date": RETURN,
        "depart_time": datetime.time(18, 55),
        "return_time": datetime.time(7, 30),
        "airline_code": "IZ",
        "flight_number": "6404",
        "outbound_stops": 0,
        "return_stops": 1,
        "outbound_minutes": 300,
        "return_minutes": 420,
        "price_usd": price,
        "price_seen_on": datetime.date(2030, 5, 20),
        **overrides,
    }


def test_trip_shows_live_options_with_hotel_prices(client, cur, live):
    add_exchange_rate(cur, "ILS", 0.25)
    add_airline(cur, "IZ", "Arkia")
    add_hotel(cur, "BCN", avg_usd=100, budget_usd=60, luxury_usd=None, sample_size=5)
    add_flight(cur, "BCN", DEPART, RETURN, price_usd=999)  # collected data is ignored when live answers
    live["options"] = [live_option(176), live_option(231, airline_code="XX", flight_number=None)]

    body = trip(client, cur, currency="ILS").json()

    assert (body["source"], body["live_status"]) == ("live", "found")
    assert body["exact_dates"] is True
    assert (body["flight_out_date"], body["flight_return_date"]) == ("2030-06-01", "2030-06-08")
    assert body["currency"] == "ILS"
    assert body["flights"][0] == {
        "depart_date": "2030-06-01",
        "return_date": "2030-06-08",
        "airline_code": "IZ",
        "airline_name": "Arkia",
        "flight_number": "6404",
        "depart_time": "18:55:00",
        "return_time": "07:30:00",
        "outbound_stops": 0,
        "return_stops": 1,
        "outbound_minutes": 300,
        "return_minutes": 420,
        "price_amount": 704.0,  # $176 at 0.25 USD per ILS
        "price_seen_on": "2030-05-20",
    }
    assert body["flights"][1]["airline_name"] is None  # code not in the airlines table
    assert body["hotel"] == {
        "nights": 7,
        "rooms": 1,
        "price_age_days": 0,
        "budget": {"per_night_amount": 240.0, "total_amount": 1680.0},
        "average": {"per_night_amount": 400.0, "total_amount": 2800.0},
        "luxury": None,  # no luxury price on file
    }


@pytest.mark.parametrize(
    ("live_answer", "live_status"), [(None, "failed"), ([], "empty")], ids=["live-failed", "live-empty"]
)
def test_trip_falls_back_to_the_nearest_collected_dates(client, cur, live, live_answer, live_status):
    live["options"] = live_answer
    add_hotel(cur, "BCN", avg_usd=100)
    nearest_depart = DEPART + datetime.timedelta(days=1)  # a 6-night trip
    # The same flight seen twice: only the price seen last is an option.
    add_flight(cur, "BCN", nearest_depart, RETURN, price_usd=300, airline_code="IZ",
               price_seen_on=datetime.date(2030, 5, 1))
    add_flight(cur, "BCN", nearest_depart, RETURN, price_usd=280, airline_code="IZ",
               price_seen_on=datetime.date(2030, 5, 3))
    add_flight(cur, "BCN", nearest_depart, RETURN, price_usd=250, airline_code="W4", number_of_stops=1,
               return_stops=0, price_seen_on=datetime.date(2030, 5, 3))
    # Cheapest, but seen before the newest price for these dates: not an option.
    add_flight(cur, "BCN", nearest_depart, RETURN, price_usd=200, airline_code="U2",
               price_seen_on=datetime.date(2030, 5, 2))
    # Farther from the request, so not the pair shown.
    add_flight(cur, "BCN", DEPART + datetime.timedelta(days=3), RETURN, price_usd=100)

    body = trip(client, cur).json()

    assert (body["source"], body["live_status"]) == ("collected", live_status)
    assert body["exact_dates"] is False
    assert body["flight_out_date"] == nearest_depart.isoformat()
    assert [(f["airline_code"], f["price_amount"]) for f in body["flights"]] == [("W4", 250.0), ("IZ", 280.0)]
    w4 = body["flights"][0]
    assert (w4["outbound_stops"], w4["return_stops"]) == (1, 0)
    assert [w4[k] for k in ("outbound_minutes", "return_minutes")] == [None] * 2
    assert body["hotel"]["nights"] == 6


def test_live_search_switched_off_is_told_apart_from_a_failure(client, cur, monkeypatch):
    monkeypatch.setattr(live_flights_module, "LIVE_FLIGHT_SEARCH", False)

    assert trip(client, cur).json()["live_status"] == "off"


def test_trip_with_no_flights_anywhere(client, cur):
    body = trip(client, cur).json()

    assert body["source"] is None
    assert body["flights"] == []
    assert body["exact_dates"] is False
    assert body["hotel"]["nights"] == 7  # the requested trip, with no flight to follow
    assert body["hotel"]["average"] is None  # no hotel price on file either


def test_unknown_or_inactive_destination_is_404(client, cur):
    query = {"depart_date": DEPART.isoformat(), "return_date": RETURN.isoformat()}
    assert client.get("/api/v1/destinations/999999/trip", params=query).status_code == 404

    cur.execute("UPDATE destinations SET is_active = false WHERE iata_code = 'BCN'")
    assert trip(client, cur).status_code == 404


@pytest.mark.parametrize(
    ("params", "field"),
    [
        ({"return_date": DEPART.isoformat()}, None),
        ({"currency": "GBP"}, "currency"),
        ({"origin_iata": "XYZ"}, "origin_iata"),
        ({"travelers": 1, "rooms": 2}, None),
    ],
)
def test_invalid_trip_query_is_422(client, cur, params, field):
    response = trip(client, cur, **params)

    assert response.status_code == 422
    if field:
        assert [e["loc"] for e in response.json()["detail"]] == [["query", field]]


# --- GET /api/v1/destinations/{id}/date-grid ---------------------------------


def date_grid(client, cur, **params):
    query = {"depart_date": DEPART.isoformat(), "return_date": RETURN.isoformat(), "currency": "USD", **params}
    return client.get(f"/api/v1/destinations/{barcelona_id(cur)}/date-grid", params=query)


def days(n):
    return datetime.timedelta(days=n)


def test_date_grid_has_the_cheapest_flight_per_date_pair_with_tier_totals(client, cur):
    add_exchange_rate(cur, "ILS", 0.25)
    add_hotel(cur, "BCN", avg_usd=100, budget_usd=60, luxury_usd=None, sample_size=5)
    add_flight(cur, "BCN", DEPART, RETURN, price_usd=300, airline_code="IZ")
    add_flight(cur, "BCN", DEPART, RETURN, price_usd=250, airline_code="W4")  # same dates, cheaper
    add_flight(cur, "BCN", DEPART - days(3), RETURN + days(3), price_usd=400)  # the grid's corner
    add_flight(cur, "BCN", DEPART - days(4), RETURN, price_usd=100)  # a day outside the grid
    add_flight(cur, "MAD", DEPART, RETURN, price_usd=50)  # another destination

    body = date_grid(client, cur, currency="ILS").json()

    assert (body["currency"], body["days"]) == ("ILS", 3)
    assert body["cells"] == [
        {
            "depart_date": "2030-05-29",
            "return_date": "2030-06-11",
            "nights": 13,
            "flight_amount": 1600.0,  # $400 at 0.25 USD per ILS
            "total_amount": {"budget": 4720.0, "average": 6800.0, "luxury": None},  # 400 + 13 * 60 / 100
        },
        {
            "depart_date": "2030-06-01",
            "return_date": "2030-06-08",
            "nights": 7,
            "flight_amount": 1000.0,
            "total_amount": {"budget": 2680.0, "average": 3800.0, "luxury": None},  # 250 + 7 * 60 / 100
        },
    ]


def test_trip_and_date_grid_price_the_whole_party(client, cur, live):
    add_hotel(cur, "BCN", avg_usd=100, budget_usd=60, luxury_usd=None, sample_size=5)
    add_flight(cur, "BCN", DEPART, RETURN, price_usd=250)

    body = trip(client, cur, travelers=4, rooms=2).json()
    grid = date_grid(client, cur, travelers=4, rooms=2).json()

    assert body["flights"][0]["price_amount"] == 250  # still per traveler
    assert body["hotel"]["rooms"] == 2
    assert body["hotel"]["average"] == {"per_night_amount": 100.0, "total_amount": 1400.0}  # 2 rooms x 7 nights
    cell = grid["cells"][0]
    assert cell["flight_amount"] == 250
    assert cell["total_amount"] == {"budget": 4 * 250 + 2 * 7 * 60, "average": 4 * 250 + 2 * 7 * 100, "luxury": None}


def test_date_grid_can_center_on_a_return_before_the_departure(client, cur):
    # Moved a week later from a 7-night trip: centered on the same day (the
    # 8th), yet the grid still holds trips - here out on the 6th, back on the 9th.
    add_flight(cur, "BCN", RETURN - days(2), RETURN + days(1), price_usd=210)
    response = date_grid(client, cur, depart_date=RETURN.isoformat(), return_date=RETURN.isoformat())

    assert response.status_code == 200
    assert [c["flight_amount"] for c in response.json()["cells"]] == [210.0]
    # But a grid with no return after any of its departures is a 422.
    far_back = (RETURN - days(7)).isoformat()
    assert date_grid(client, cur, depart_date=RETURN.isoformat(), return_date=far_back).status_code == 422


def test_date_grid_without_flights_or_destination(client, cur):
    assert date_grid(client, cur).json()["cells"] == []

    query = {"depart_date": DEPART.isoformat(), "return_date": RETURN.isoformat()}
    assert client.get("/api/v1/destinations/999999/date-grid", params=query).status_code == 404
    assert date_grid(client, cur, origin_iata="XYZ").status_code == 422


# --- storing live results ---------------------------------------------------


def stored_live_rows(cur):
    cur.execute(
        "SELECT airline_code, price_amount_usd, number_of_stops, return_stops, depart_time"
        " FROM flight_price_observations WHERE source = 'live_search' ORDER BY price_amount_usd"
    )
    return cur.fetchall()


def test_live_options_are_stored_once(client, cur, live):
    live["options"] = [live_option(176), live_option(231, airline_code="W4", depart_time=datetime.time(10, 50))]

    trip(client, cur)
    trip(client, cur)  # the same quotes again: nothing new

    rows = stored_live_rows(cur)
    assert [(r["airline_code"], r["price_amount_usd"], r["number_of_stops"], r["return_stops"]) for r in rows] == [
        ("IZ", 176, 0, 1),
        ("W4", 231, 0, 1),
    ]


def test_live_option_without_a_search_date_is_shown_but_not_stored(client, cur, live):
    # Stored, it could never be recognized again (see the collector's same rule).
    live["options"] = [live_option(176), live_option(231, airline_code="W4", price_seen_on=None)]

    response = trip(client, cur)

    assert [f["airline_code"] for f in response.json()["flights"]] == ["IZ", "W4"]
    assert [r["airline_code"] for r in stored_live_rows(cur)] == ["IZ"]


@pytest.mark.parametrize("second_price", [176, 231], ids=["same-price", "different-price"])
def test_same_airline_and_stops_at_different_times_are_two_flights(client, cur, live, second_price):
    # Neither duplicate check once looked at flight times, so
    # the second flight was dropped as "already stored" - at a different
    # price too, since one save shares a single observed_at.
    live["options"] = [live_option(176), live_option(second_price, depart_time=datetime.time(6, 0))]

    trip(client, cur)

    assert sorted(r["depart_time"] for r in stored_live_rows(cur)) == [datetime.time(6, 0), datetime.time(18, 55)]


def test_stored_live_results_feed_the_estimate_and_the_fallback(client, cur, live):
    add_hotel(cur, "BCN", avg_usd=100)
    live["options"] = [live_option(559, airline_code="LY"), live_option(176, airline_code="W4")]
    trip(client, cur)

    estimate_pick = estimate_all_tiers(cur, "TLV", DEPART, RETURN)["average"][0][0]
    fallback = get_collected_flight_options(cur, "TLV", barcelona_id(cur), DEPART, RETURN)

    assert (estimate_pick["airline_code"], estimate_pick["flight_total_usd"]) == ("W4", 176)
    assert [r["airline_code"] for r in fallback] == ["W4", "LY"]  # the ranking's pick comes first


def test_a_price_tie_picks_the_same_flight_for_the_estimate_and_the_fallback(client, cur):
    # One collector run stores a destination's rows with one observed_at, so
    # only a unique tie-break (observation_id) keeps the two queries agreeing.
    seen = datetime.date(2030, 5, 20)
    for airline in ("LY", "W4", "IZ"):
        add_flight(cur, "BCN", DEPART, RETURN, price_usd=200, airline_code=airline, price_seen_on=seen)
    add_hotel(cur, "BCN", avg_usd=100)

    estimate_pick = estimate_all_tiers(cur, "TLV", DEPART, RETURN)["average"][0][0]
    fallback = get_collected_flight_options(cur, "TLV", barcelona_id(cur), DEPART, RETURN)

    assert estimate_pick["airline_code"] == fallback[0]["airline_code"] == "IZ"  # the last one stored


def test_collection_volume_counts_searches_apart_from_the_collector(client, cur, live):
    add_flight(cur, "MAD", DEPART, RETURN, price_usd=250)
    live["options"] = [live_option(176), live_option(231, airline_code="W4")]
    trip(client, cur)

    volume = client.get("/api/v1/data-quality").json()["collection_volume"]

    assert [(v["observations_collected"], v["observations_from_searches"]) for v in volume] == [(1, 2)]


def test_two_offers_for_the_same_flight_times_are_both_stored_once(client, cur, live):
    # Seen live 2026-10-08: GQ TLV-BCN 23:30/22:45 offered at $290 and $376 in
    # one answer - same airline, stops and times, a different connection or
    # fare. uq_flight_obs ignored the price, so one save kept only the first,
    # and the next view stored the other.
    live["options"] = [live_option(290, airline_code="GQ"), live_option(376, airline_code="GQ")]

    trip(client, cur)
    first_view = [r["price_amount_usd"] for r in stored_live_rows(cur)]
    trip(client, cur)

    assert first_view == [290, 376]
    assert len(stored_live_rows(cur)) == 2
