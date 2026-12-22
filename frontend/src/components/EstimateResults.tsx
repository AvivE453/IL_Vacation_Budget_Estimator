import { useState } from "react";
import { Link } from "react-router";

import type { Schemas } from "../api/client";
import {
  crowdedRoomNote,
  destinationCount,
  formatDate,
  type HotelTier,
  money,
  nights,
  nightsBetween,
  rooms,
  TIER_NAMES,
  TIERS,
  travelers,
} from "../format";
import DestinationCard from "./DestinationCard";

type Props = {
  request: Schemas["EstimateRequest"];
  response: Schemas["EstimateResponse"];
  destinations: Schemas["Destination"][];
};

export default function EstimateResults({ request, response, destinations }: Props) {
  // The response has all three tiers, so switching is instant - no new request.
  // Only the requested tier was saved to history.
  const [tier, setTier] = useState<HotelTier>(request.hotel_tier ?? "average");
  const chosen = response.tiers[tier];
  const requestedNights = nightsBetween(request.depart_date, request.return_date);
  const { currency } = response;
  const budgetFiltered = response.budget_amount !== null;
  const travelerCount = request.travelers ?? 1;
  const roomCount = request.rooms ?? 1;
  const roomNote = crowdedRoomNote(travelerCount, roomCount);
  const tripSearch = {
    ...request,
    currency: request.budget_currency,
    budget: request.budget_amount,
    tier,
    travelers: travelerCount,
  };

  return (
    <section className="card">
      <h2>
        {chosen.destinations.length > 0
          ? `${destinationCount(chosen.destinations.length)}${budgetFiltered ? " בתקציב שלך" : ""}`
          : "לא נמצאו יעדים"}
      </h2>
      {/* The origin comes after the dates and the party: a date or a number right
          after "TLV," would join its left-to-right run and read as "יציאה מ-2". */}
      <p className="note">
        {formatDate(request.depart_date)} – {formatDate(request.return_date)} ({nights(requestedNights)}),{" "}
        {travelers(travelerCount)} ב{rooms(roomCount)}, יציאה מ-{request.origin_iata}
        {budgetFiltered && `, תקציב ${money(response.budget_amount!, currency)}`}
      </p>
      {!budgetFiltered && (
        <p className="error">
          אין לנו שער המרה ל-{request.budget_currency}, ולכן אי אפשר לסנן לפי התקציב: מוצגים כל היעדים, במחיריהם בדולרים.
        </p>
      )}

      <div className="segmented" role="group" aria-label="רמת המלון">
        {TIERS.map((t) => (
          <button key={t} type="button" aria-pressed={t === tier} onClick={() => setTier(t)}>
            מלון {TIER_NAMES[t]}
          </button>
        ))}
      </div>

      {chosen.destinations.length > 0 ? (
        <>
          <p className="note">
            {chosen.exact_dates_only
              ? "מוצגים רק יעדים עם טיסה בדיוק בתאריכים האלה."
              : "לאף יעד אין טיסה בדיוק בתאריכים האלה, ולכן מוצגים התאריכים הקרובים ביותר לכל יעד."}{" "}
            מוצגים רק יעדים שיש להם גם מחיר טיסה וגם מחיר מלון. לתמונה המלאה של הנתונים החסרים:{" "}
            <Link to="/data-quality">איכות הנתונים</Link>.
          </p>
          {roomNote && <p className="note">{roomNote}</p>}
          <div className="card-grid">
            {chosen.destinations.map((d, index) => (
              <DestinationCard
                key={d.destination_id}
                estimate={d}
                destination={destinations.find((place) => place.destination_id === d.destination_id)}
                search={tripSearch}
                currency={currency}
                budget={response.budget_amount}
                isCheapest={index === 0}
              />
            ))}
          </div>
        </>
      ) : chosen.has_missing_data ? (
        <p>
          לאף יעד אין גם מחיר טיסה וגם מחיר מלון בתאריכים האלה. זה חוסר בנתונים, לא התקציב שלך. לפרטים:{" "}
          <Link to="/data-quality">איכות הנתונים</Link>.
        </p>
      ) : (
        <p>
          אין יעדים עם מחיר טיסה ומלון{budgetFiltered && " בתקציב שלך"} בתאריכים האלה. נסו תאריכים אחרים, תקציב גבוה
          יותר או מלון חסכוני יותר.
        </p>
      )}

      <p>
        <Link to={`/history/${response.search_id}`} className="btn">
          לדירוג השמור של החיפוש
        </Link>
      </p>
    </section>
  );
}
