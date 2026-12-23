import { Link } from "react-router";

import type { Schemas } from "../api/client";
import { destinationPhoto } from "../destinationPhotos";
import {
  cityName,
  countryName,
  daysAgo,
  daysSince,
  formatDate,
  type HotelTier,
  money,
  nights,
  TIER_NAMES,
  travelers,
} from "../format";
import { destinationUrl, type TripSearch } from "../links";
import { priceChange } from "../priceChange";
import { FLIGHT_STALE_AFTER_DAYS, HOTEL_STALE_AFTER_DAYS } from "./AgeTag";
import PhotoCredit from "./PhotoCredit";

type Props = {
  estimate: Schemas["DestinationEstimate"];
  // The country and the airport code, which the estimate doesn't carry.
  destination: Schemas["Destination"] | undefined;
  search: TripSearch & { tier: HotelTier; travelers: number };
  currency: string;
  // null when nothing was filtered by budget (no exchange rate for its currency).
  budget: number | null;
  isCheapest: boolean;
};

export default function DestinationCard({ estimate, destination, search, currency, budget, isCheapest }: Props) {
  const city = cityName(estimate);
  const photo = destination && destinationPhoto(destination.iata_code);
  const datesDiffer =
    estimate.flight_out_date !== search.depart_date || estimate.flight_return_date !== search.return_date;
  const flightAge = daysSince(estimate.flight_seen_on);
  const hotelAge = estimate.hotel_price_age_days;
  const stale = flightAge > FLIGHT_STALE_AFTER_DAYS || hotelAge > HOTEL_STALE_AFTER_DAYS;
  const change = priceChange(estimate) ?? 0;

  return (
    <article className="destination-card">
      <div className="card-photo">
        {photo && <img src={photo.url} alt="" loading="lazy" />}
        {isCheapest && <span className="card-badge">הכי זול</span>}
        {photo && <PhotoCredit {...photo} />}
      </div>

      <div className="card-body">
        {destination && <div className="card-country">{countryName(destination)}</div>}
        <h3>{city}</h3>

        <ul className="card-facts">
          <li>
            טיסות הלוך-חזור, {travelers(search.travelers)}: <strong>{money(estimate.flight_total_amount, currency)}</strong>
            {estimate.airline_code && <small>{estimate.airline_name ?? estimate.airline_code}</small>}
          </li>
          <li>
            מלון {TIER_NAMES[search.tier]}, {nights(estimate.matched_nights)}:{" "}
            <strong>{money(estimate.hotel_total_amount, currency)}</strong>
          </li>
          <li className={datesDiffer ? "card-warning" : undefined}>
            {datesDiffer && "תאריכים קרובים: "}
            {formatDate(estimate.flight_out_date)} – {formatDate(estimate.flight_return_date)}
          </li>
        </ul>

        <div className="card-price">
          <div>
            <div className="card-total">{money(estimate.total_estimate_amount, currency)}</div>
            {search.travelers > 1 && (
              <small>{money(estimate.total_estimate_amount / search.travelers, currency)} לאדם</small>
            )}
            {change < 0 && <div className="tag tag-cheaper">ירד ב-{money(-change, currency)}</div>}
            {estimate.is_new && <div className="tag tag-new">חדש ברשימה</div>}
          </div>
          {budget !== null && (
            <div className="card-left">
              נחסכו <strong>{money(budget - estimate.total_estimate_amount, currency)}</strong> מהתקציב
            </div>
          )}
        </div>

        <Link
          className="btn card-link"
          to={destinationUrl(estimate.destination_id, search)}
          aria-label={`לפרטי הטיול: ${city}`}
        >
          לפרטי הטיול
        </Link>
        <div className={stale ? "card-age card-warning" : "card-age"}>
          מחיר הטיסה: {daysAgo(flightAge)} · מחיר המלון: {daysAgo(hotelAge)}
        </div>
      </div>
    </article>
  );
}
