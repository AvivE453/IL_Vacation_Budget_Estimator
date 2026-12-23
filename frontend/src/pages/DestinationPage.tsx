import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";

import { api, ApiError, type Schemas, unwrap } from "../api/client";
import AgeTag, { HOTEL_STALE_AFTER_DAYS } from "../components/AgeTag";
import DateGrid from "../components/DateGrid";
import FlightCard from "../components/FlightCard";
import PhotoCredit from "../components/PhotoCredit";
import { destinationPhoto } from "../destinationPhotos";
import {
  cityName,
  countryName,
  crowdedRoomNote,
  formatDate,
  money,
  nights,
  nightsBetween,
  TIER_NAMES,
  rooms,
  TIERS,
  travelers,
} from "../format";
import { aviasalesUrl, googleHotelsUrl } from "../links";

type Currency = Schemas["EstimateRequest"]["budget_currency"] & string;

// The cheapest ones: a live search can bring over 20, which would push the date grid far down.
const FLIGHTS_SHOWN_FIRST = 5;

// Where the flights shown come from. An empty live search isn't mentioned: it's the common case,
// and next to a collected flight for these very dates it reads as "no flights".
function flightsNote(trip: Schemas["Trip"]): string {
  if (trip.source === "live") {
    return "מחירים עדכניים לתאריכים המדויקים.";
  }
  const liveProblem = { failed: "החיפוש העדכני נכשל. ", off: "החיפוש העדכני כבוי. ", empty: "", found: "" }[
    trip.live_status
  ];
  if (trip.source === "collected" && trip.exact_dates) {
    return `${liveProblem}המחיר לתאריכים שלך נאסף בחיפוש קודם, וייתכן שהשתנה מאז.`;
  }
  const notFound =
    trip.source === null
      ? "לא מצאנו טיסות בתאריכים שלך או עד 4 ימים מהם."
      : `לא מצאנו טיסות בתאריכים שלך. מוצגות טיסות בתאריכים הקרובים: ${formatDate(trip.flight_out_date!)} – ${formatDate(trip.flight_return_date!)}.`;
  return `${liveProblem}${notFound} בטבלת התאריכים הגמישים למטה אפשר לראות לאילו תאריכים יש מחירים.`;
}

// One destination on the user's dates: every flight option (live when
// Travelpayouts answers), the city's hotel prices, and the flexible-dates grid.
// The search lives in the URL (see links.ts), so picking a grid cell or a
// tier is just a new URL.
export default function DestinationPage() {
  const destinationId = Number(useParams().destinationId);
  const [searchParams, setSearchParams] = useSearchParams();
  const [directOnly, setDirectOnly] = useState(false);
  const [showAll, setShowAll] = useState(false);

  const query = {
    depart_date: searchParams.get("depart_date") ?? "",
    return_date: searchParams.get("return_date") ?? "",
    origin_iata: searchParams.get("origin_iata") ?? "TLV",
    currency: (searchParams.get("currency") ?? "ILS") as Currency,
    travelers: Number(searchParams.get("travelers") ?? 1),
    rooms: Number(searchParams.get("rooms") ?? 1),
  };
  // The API never sees the tier or the budget, so a hand-edited URL is checked here.
  const tier = TIERS.find((option) => option === searchParams.get("tier")) ?? "average";
  const budgetParam = Number(searchParams.get("budget"));
  const budget = Number.isFinite(budgetParam) && budgetParam > 0 ? budgetParam : null;
  const path = { destination_id: destinationId };
  const ready = Number.isInteger(destinationId) && query.depart_date !== "" && query.return_date !== "";

  const trip = useQuery({
    queryKey: ["trip", destinationId, query],
    queryFn: () => unwrap(api.GET("/api/v1/destinations/{destination_id}/trip", { params: { path, query } })),
    enabled: ready,
    // A live search: don't ask again when the window regains focus. Five minutes
    // after the page is left, the answer is dropped.
    staleTime: Infinity,
    // After picking other dates, keep showing the last trip until the new one arrives.
    placeholderData: keepPreviousData,
  });
  function updateSearch(changes: Record<string, string>) {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      Object.entries(changes).forEach(([key, value]) => next.set(key, value));
      return next;
    });
  }

  const notFound = !ready || (trip.error instanceof ApiError && trip.error.status === 404);
  if (notFound) {
    return (
      <div className="card">
        <h1>היעד לא נמצא</h1>
        <p>
          <Link to="/">לחיפוש חדש</Link>
        </p>
      </div>
    );
  }
  if (trip.isPending) {
    return <p className="updating">מחפשים מחירים עדכניים לתאריכים האלה...</p>;
  }
  if (trip.error) {
    return <p className="error">לא הצלחנו לטעון את הטיול: {trip.error.message}</p>;
  }

  const t = trip.data;
  const photo = destinationPhoto(t.destination.iata_code);
  const hotel = t.hotel[tier];
  const flights = t.flights.filter(
    (f) => !directOnly || (f.outbound_stops === 0 && (f.return_stops === 0 || f.return_stops === null)),
  );
  const shownFlights = showAll ? flights : flights.slice(0, FLIGHTS_SHOWN_FIRST);
  // A flight's price is per traveler; the hotel's total already covers every room.
  const partyCost = (flightPrice: number) => flightPrice * query.travelers + (hotel?.total_amount ?? 0);
  const roomNote = crowdedRoomNote(query.travelers, query.rooms);
  const requestedNights = nightsBetween(query.depart_date, query.return_date);
  // All the flights found share one pair of dates, which may be a few days off the requested ones.
  // The hotel is priced for it too, so both searches use it.
  const checkIn = t.flight_out_date ?? query.depart_date;
  const checkOut = t.flight_return_date ?? query.return_date;
  const flightSearchLink = (
    <a
      className="btn"
      href={aviasalesUrl({
        origin: query.origin_iata,
        destination: t.destination.iata_code,
        depart: checkIn,
        back: checkOut,
        travelers: query.travelers,
      })}
      target="_blank"
      rel="noopener noreferrer"
    >
      לחיפוש טיסה ב-Aviasales ↗
    </a>
  );
  const cheapestFlight = t.flights.length > 0 ? Math.min(...t.flights.map((f) => f.price_amount)) : null;

  return (
    <>
      <div className={photo ? "hero hero-destination" : "hero"}>
        <h1>
          {cityName(t.destination)}, {countryName(t.destination)}
        </h1>
        {/* The origin comes after the dates and the party, as in EstimateResults:
            a date or a number right after "TLV," would join its left-to-right run. */}
        <p>
          {formatDate(query.depart_date)} – {formatDate(query.return_date)} ({nights(requestedNights)}),{" "}
          {travelers(query.travelers)} ב{rooms(query.rooms)}, יציאה מ-{query.origin_iata}
          {budget !== null && `, תקציב ${money(budget, query.currency)}`}
        </p>
        {photo && (
          <>
            <img src={photo.url} alt="" />
            <PhotoCredit {...photo} />
          </>
        )}
      </div>

      {trip.isPlaceholderData && <p className="updating">מחפשים מחירים עדכניים לתאריכים החדשים...</p>}

      <div className="card">
        {cheapestFlight !== null && hotel !== null ? (
          <div className="trip-summary">
            <div>
              <div className="note">הטיול הזה, עם הטיסה הזולה ומלון {TIER_NAMES[tier]}</div>
              <div className="big">{money(partyCost(cheapestFlight), t.currency)}</div>
              {query.travelers > 1 && (
                <div className="note">{money(partyCost(cheapestFlight) / query.travelers, t.currency)} לאדם</div>
              )}
            </div>
            <div>
              <div className="note">טיסות, {travelers(query.travelers)}</div>
              <strong>{money(cheapestFlight * query.travelers, t.currency)}</strong>
            </div>
            <div>
              <div className="note">
                מלון, {nights(t.hotel.nights)}, {rooms(t.hotel.rooms)}
              </div>
              <strong>{money(hotel.total_amount, t.currency)}</strong>{" "}
              <span className="note">({money(hotel.per_night_amount, t.currency)} ללילה)</span>
            </div>
          </div>
        ) : (
          hotel === null && <p>אין לנו מחיר למלון {TIER_NAMES[tier]} בעיר הזו.</p>
        )}
        <p className="note">
          {flightsNote(t)}{" "}
          <AgeTag label="מחירי המלון עודכנו" days={t.hotel.price_age_days} staleAfter={HOTEL_STALE_AFTER_DAYS} />
        </p>
        {roomNote && <p className="note">{roomNote}</p>}
        <div className="segmented" role="group" aria-label="רמת המלון">
          {TIERS.map((option) => (
            <button key={option} type="button" aria-pressed={option === tier} onClick={() => updateSearch({ tier: option })}>
              מלון {TIER_NAMES[option]}
            </button>
          ))}
        </div>
        <div className="search-links">
          <a
            className="btn"
            href={googleHotelsUrl({
              city: t.destination.city_name,
              country: t.destination.country_name,
              checkIn,
              checkOut,
              currency: t.currency,
            })}
            target="_blank"
            rel="noopener noreferrer"
          >
            לחיפוש מלון ב{cityName(t.destination)} ↗
          </a>
          {t.flights.length === 0 && flightSearchLink}
        </div>
      </div>

      {t.flights.length > 0 && (
        <section className="card">
          <h2>טיסות</h2>
          <label>
            <input type="checkbox" checked={directOnly} onChange={(e) => setDirectOnly(e.target.checked)} /> טיסות
            ישירות בלבד
          </label>
          <p className="note">
            המחירים להלוך-חזור, בלי מזוודה. השעות הן שעות היציאה.
          </p>
          {/* role: Safari drops a list's own when its bullets are hidden. */}
          <ul className="flight-list" role="list" aria-label="טיסות">
            {shownFlights.map((f, index) => (
              // No id of its own: two options can share airline, times and price.
              <FlightCard key={index} flight={f} currency={t.currency} />
            ))}
          </ul>
          {flights.length === 0 && <p>אין טיסות ישירות בין האפשרויות האלה.</p>}
          <div className="search-links">
            {shownFlights.length < flights.length && (
              <button type="button" className="btn" onClick={() => setShowAll(true)}>
                הצגת כל {flights.length} הטיסות
              </button>
            )}
            {flightSearchLink}
          </div>
        </section>
      )}

      {/* A new key per trip: picking a cell re-centers the grid on it, instead of
          keeping how far the arrows moved it. */}
      <DateGrid
        key={`${query.depart_date}|${query.return_date}`}
        destinationId={destinationId}
        query={query}
        tier={tier}
        onPick={(depart, back) => updateSearch({ depart_date: depart, return_date: back })}
      />
    </>
  );
}
