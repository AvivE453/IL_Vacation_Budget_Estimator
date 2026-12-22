import type { Schemas } from "./api/client";

export type TripSearch = {
  depart_date: string;
  return_date: string;
  origin_iata: string;
  currency: Schemas["EstimateRequest"]["budget_currency"];
  budget?: number;
  tier?: Schemas["EstimateRequest"]["hotel_tier"];
  travelers?: number;
  rooms?: number;
};

// The destination view keeps its search in the URL, so a refresh, the Back
// button or a shared link shows the same trip.
export function destinationUrl(destinationId: number, search: TripSearch): string {
  const params = new URLSearchParams({
    depart_date: search.depart_date,
    return_date: search.return_date,
    origin_iata: search.origin_iata,
    currency: search.currency ?? "ILS",
    tier: search.tier ?? "average",
    travelers: String(search.travelers ?? 1),
    rooms: String(search.rooms ?? 1),
  });
  if (search.budget !== undefined) {
    params.set("budget", String(search.budget));
  }
  return `/destinations/${destinationId}?${params}`;
}

type FlightSearch = { origin: string; destination: string; depart: string; back: string; travelers: number };

// Aviasales' own address for a round trip, as in the links it returns: TLV0711PAR14112 is
// Tel Aviv to Paris, 7.11 to 14.11, 2 travelers (one digit, and our searches stop at 9).
export function aviasalesUrl({ origin, destination, depart, back, travelers }: FlightSearch): string {
  const dayMonth = (isoDate: string) => isoDate.slice(8, 10) + isoDate.slice(5, 7);
  return `https://www.aviasales.com/search/${origin}${dayMonth(depart)}${destination}${dayMonth(back)}${travelers}`;
}

type HotelSearch = { city: string; country: string; checkIn: string; checkOut: string; currency: string };

// Google Hotels has no documented link format. Dates written in the search text fill its date
// fields, date parameters are ignored, and it always starts at 2 guests (checked 2026-12-22).
export function googleHotelsUrl({ city, country, checkIn, checkOut, currency }: HotelSearch): string {
  const params = new URLSearchParams({
    q: `hotels in ${city}, ${country} from ${checkIn} to ${checkOut}`,
    hl: "iw",
    curr: currency,
  });
  return `https://www.google.com/travel/search?${params}`;
}
