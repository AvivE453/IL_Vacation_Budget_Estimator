import datetime

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from api.deps import Cursor, SessionId
from api.errors import NOT_FOUND
from api.routes.destinations import Destination
from api.routes.estimates import EstimateRequest, HotelTier, require_known_origin
from app.currency import from_usd
from app.queries import get_destination, get_recent_searches, insert_search_query
from app.search import display_currency_and_rate

router = APIRouter()


class CheapestResult(BaseModel):
    city_name: str
    city_name_he: str | None = Field(description="Hebrew name; null when the seed has none (show city_name)")
    iata_code: str
    estimated_total_amount: float


class RecentSearch(BaseModel):
    # Read from the search_queries column, sent as search_id - the same name
    # POST /estimates returns it under.
    search_id: int = Field(validation_alias="search_query_id")
    origin_iata: str
    depart_date: datetime.date
    return_date: datetime.date
    budget_amount: float
    budget_currency: str
    hotel_tier: HotelTier
    travelers: int
    rooms: int
    created_at: datetime.datetime
    currency: str = Field(description="Amounts are in the search's budget currency, or USD if it has no rate")
    destination: Destination | None = Field(description="The one searched; null for a search of every destination")
    result_count: int
    cheapest: CheapestResult | None = Field(description="null when no results were saved; one destination's never are")


class DestinationSearchRequest(EstimateRequest):
    destination_id: int


class SavedSearch(BaseModel):
    search_id: int


# This browser's recent searches, newest first; one run several times is listed once.
@router.get("/searches")
def list_searches(cur: Cursor, session_id: SessionId) -> list[RecentSearch]:
    searches = get_recent_searches(cur, session_id)
    # One lookup per currency, not per search.
    rates = {c: display_currency_and_rate(cur, c) for c in {s["budget_currency"] for s in searches}}

    def recent_search(row):
        currency, usd_per_unit = rates[row["budget_currency"]]
        cheapest = None
        if row["result_count"] > 0:
            cheapest = {**row, "estimated_total_amount": from_usd(row["estimated_total_usd"], usd_per_unit)}
        return RecentSearch.model_validate({**row, "currency": currency, "cheapest": cheapest})

    return [recent_search(row) for row in searches]


# Saves a search for one destination to this browser's history. What was asked only: its flights
# come from GET /destinations/{id}/trip, which other pages open too without it being a search.
@router.post("/searches", status_code=201, responses=NOT_FOUND)
def save_destination_search(body: DestinationSearchRequest, cur: Cursor, session_id: SessionId) -> SavedSearch:
    require_known_origin(cur, body.origin_iata, location="body")
    if get_destination(cur, body.destination_id) is None:
        raise HTTPException(status_code=404, detail="Destination not found")
    search_id = insert_search_query(
        cur, session_id, body.origin_iata, body.depart_date, body.return_date,
        body.budget_amount, body.budget_currency, body.hotel_tier,
        travelers=body.travelers, rooms=body.rooms, destination_id=body.destination_id,
    )
    return SavedSearch(search_id=search_id)
