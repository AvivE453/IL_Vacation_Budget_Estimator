# The fixed data the Playwright tests (frontend/e2e/) expect, on top of the
# seeded destinations. Totals for a couple in one room, the form's default, in
# ILS at 0.25 USD per ILS (x4):
#   Barcelona  2 x $300 + 7 x $100 = $1300 = 5200 ILS  (average hotels)
#   Rome       2 x $250 + 7 x $120 = $1340 = 5360 ILS
# Barcelona also has flights on nearby dates for the flexible-dates grid.

import datetime

from tests.factories import add_airline, add_exchange_rate, add_flight, add_hotel

DEPART = datetime.date(2030, 6, 1)
RETURN = datetime.date(2030, 6, 8)
# Unlike the trip dates, a price is always seen in the past: a fixed future
# date showed as "seen -1309 days ago". The database is rebuilt every run.
SEEN_ON = datetime.date.today() - datetime.timedelta(days=2)


def add_e2e_data(cur):
    add_exchange_rate(cur, "ILS", 0.25)
    add_airline(cur, "IZ", "Arkia")
    add_hotel(cur, "BCN", avg_usd=100, budget_usd=60, luxury_usd=250)
    add_hotel(cur, "FCO", avg_usd=120, budget_usd=70, luxury_usd=300)

    add_flight(cur, "BCN", DEPART, RETURN, price_usd=300, airline_code="IZ", price_seen_on=SEEN_ON, number_of_stops=0)
    add_flight(cur, "FCO", DEPART, RETURN, price_usd=250, airline_code="IZ", price_seen_on=SEEN_ON, number_of_stops=1)
    for depart_offset, return_offset, price in [(-2, 0, 280), (1, 1, 350), (3, -1, 210)]:
        add_flight(
            cur, "BCN",
            DEPART + datetime.timedelta(days=depart_offset),
            RETURN + datetime.timedelta(days=return_offset),
            price_usd=price, airline_code="IZ", price_seen_on=SEEN_ON,
        )
