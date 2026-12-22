import type { Schemas } from "../api/client";
import { daysSince, duration, legTime, money, stops } from "../format";
import AgeTag, { FLIGHT_STALE_AFTER_DAYS } from "./AgeTag";

type LegProps = { name: string; date: string; time: string | null; stopCount: number | null; minutes: number | null };

// Collected prices have no duration, and older ones no return stops: what's missing is left out.
function Leg({ name, date, time, stopCount, minutes }: LegProps) {
  const details = [stopCount !== null && stops(stopCount), minutes !== null && `${duration(minutes)} שעות`];
  return (
    <div className="flight-leg">
      <span className="note">{name}</span>
      <strong>{legTime(date, time)}</strong>
      <span className="note">{details.filter(Boolean).join(" · ")}</span>
    </div>
  );
}

type Props = {
  flight: Schemas["FlightOption"];
  currency: string;
  // Used when the flight has no link of its own: collected prices don't.
  searchUrl: string;
};

export default function FlightCard({ flight, currency, searchUrl }: Props) {
  return (
    <li className="flight-card">
      <div className="flight-airline">
        <strong>{flight.airline_name ?? flight.airline_code ?? "חברה לא ידועה"}</strong>
        {flight.flight_number && <small>טיסה {flight.flight_number}</small>}
      </div>
      <div className="flight-legs">
        <Leg
          name="הלוך"
          date={flight.depart_date}
          time={flight.depart_time}
          stopCount={flight.outbound_stops}
          minutes={flight.outbound_minutes}
        />
        <Leg
          name="חזור"
          date={flight.return_date}
          time={flight.return_time}
          stopCount={flight.return_stops}
          minutes={flight.return_minutes}
        />
      </div>
      <div className="flight-price">
        <div>
          <span className="card-total">{money(flight.price_amount, currency)}</span> <small>לאדם</small>
        </div>
        <AgeTag
          label="נראה"
          days={flight.price_seen_on === null ? null : daysSince(flight.price_seen_on)}
          staleAfter={FLIGHT_STALE_AFTER_DAYS}
        />
        <a href={flight.booking_url ?? searchUrl} target="_blank" rel="noopener noreferrer">
          לחיפוש ב-Aviasales ↗
        </a>
      </div>
    </li>
  );
}
