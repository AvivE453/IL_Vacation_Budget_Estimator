import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { api, type Schemas, unwrap } from "../api/client";
import {
  addDays,
  dayMonth,
  formatDate,
  type HotelTier,
  money,
  nights,
  TIER_NAMES,
  todayIso,
  weekday,
} from "../format";

type TripQuery = {
  depart_date: string;
  return_date: string;
  origin_iata: string;
  currency: Schemas["EstimateRequest"]["budget_currency"];
  travelers: number;
  rooms: number;
};

type Props = {
  destinationId: number;
  query: TripQuery;
  tier: HotelTier;
  onPick: (departDate: string, returnDate: string) => void;
};

// The arrows move the grid a week at a time.
const STEP_DAYS = 7;

// By rank, not by distance from the cheapest: one very expensive date would otherwise leave
// every other one looking cheap.
function priceLevel(price: number, sortedPrices: number[]): "low" | "mid" | "high" {
  const last = sortedPrices.length - 1;
  if (price <= sortedPrices[Math.floor(last / 3)]) {
    return "low";
  }
  return price >= sortedPrices[Math.ceil((2 * last) / 3)] ? "high" : "mid";
}

function DateHeader({ date, scope, pointed }: { date: string; scope: "col" | "row"; pointed: boolean }) {
  return (
    <th scope={scope} className={pointed ? "pointed" : undefined}>
      <small>{weekday(date)}</small> <span>{dayMonth(date)}</span>
    </th>
  );
}

// Departure dates down the side, return dates across the top, each cell the
// cheapest of the round trips last seen for exactly that pair. Colored by the
// flight, not the total: the hotel costs the same each night, so totals would
// only rank short trips first. A dot is a pair with no flight on file: missing
// data, not a price of zero.
//
// The grid starts around the trip's dates and the arrows move it; the page
// gives it a new key when the trip's dates change, so a picked cell starts a
// fresh grid around the new trip.
export default function DateGrid({ destinationId, query, tier, onPick }: Props) {
  const [shift, setShift] = useState({ depart: 0, back: 0 });
  // The cell under the mouse or in focus: its two dates light up.
  const [pointed, setPointed] = useState<{ depart: string; back: string } | null>(null);
  const center = {
    ...query,
    depart_date: addDays(query.depart_date, shift.depart),
    return_date: addDays(query.return_date, shift.back),
  };
  const grid = useQuery({
    queryKey: ["date-grid", destinationId, center],
    queryFn: () =>
      unwrap(
        api.GET("/api/v1/destinations/{destination_id}/date-grid", {
          params: { path: { destination_id: destinationId }, query: center },
        }),
      ),
    // While the next week loads, keep showing this one.
    placeholderData: keepPreviousData,
  });

  if (grid.isPending) {
    return <p className="updating">טוען תאריכים גמישים...</p>;
  }
  if (grid.error) {
    return <p className="error">לא הצלחנו לטעון תאריכים גמישים: {grid.error.message}</p>;
  }

  const { days, currency } = grid.data;
  // A departure that has already passed can't be booked: its cells are shown
  // as unavailable, and left out of the counts and the colors.
  const today = todayIso();
  const cellList = grid.data.cells.filter((cell) => cell.depart_date >= today);
  const offsets = Array.from({ length: 2 * days + 1 }, (_, i) => i - days);
  const departDates = offsets.map((offset) => addDays(center.depart_date, offset));
  const returnDates = offsets.map((offset) => addDays(center.return_date, offset));
  const cells = new Map(cellList.map((cell) => [`${cell.depart_date}|${cell.return_date}`, cell]));

  const sortedPrices = cellList.map((cell) => cell.flight_amount).sort((a, b) => a - b);

  // A move is allowed while the grid still holds a trip - its latest return
  // after its earliest departure; its middle pair needn't be one - and an
  // earlier departure only while some of its departures are still ahead.
  // (A grid around a trip that leaves today already starts in the past.)
  function canMove(departDays: number, backDays: number): boolean {
    const depart = addDays(center.depart_date, departDays);
    const back = addDays(center.return_date, backDays);
    const holdsATrip = addDays(back, days) > addDays(depart, -days);
    const someDepartureAhead = departDays >= 0 || addDays(depart, days) >= today;
    return holdsATrip && someDepartureAhead;
  }

  function move(departDays: number, backDays: number) {
    setShift({ depart: shift.depart + departDays, back: shift.back + backDays });
  }

  const arrow = (label: string, symbol: string, departDays: number, backDays: number) => (
    <button
      type="button"
      className="grid-arrow"
      aria-label={label}
      title={label}
      disabled={!canMove(departDays, backDays)}
      onClick={() => move(departDays, backDays)}
    >
      {symbol}
    </button>
  );

  const moved = shift.depart !== 0 || shift.back !== 0;

  return (
    <section className="card">
      <h2>תאריכים גמישים</h2>
      <p className="note">
        {cellList.length > 0
          ? "מחיר טיסה הלוך-חזור לאדם. לחיצה על מחיר מציגה את הטיול בתאריכים האלה."
          : "אין לנו מחירים לתאריכים האלה. החצים מציגים שבוע אחר."}
      </p>
      <div className="grid-scroll">
        <table className="date-grid" aria-label="מחירי טיסות לפי תאריכים">
          <thead>
            <tr>
              <th rowSpan={2} className="grid-axis">
                <div>
                  יציאה
                  {arrow("יציאה מוקדמת יותר", "↑", -STEP_DAYS, 0)}
                </div>
              </th>
              <th colSpan={returnDates.length} scope="colgroup" className="grid-axis">
                <div>
                  {arrow("חזרה מוקדמת יותר", "→", 0, -STEP_DAYS)}
                  חזרה
                  {arrow("חזרה מאוחרת יותר", "←", 0, STEP_DAYS)}
                </div>
              </th>
            </tr>
            <tr>
              {returnDates.map((r) => (
                <DateHeader key={r} date={r} scope="col" pointed={pointed?.back === r} />
              ))}
            </tr>
          </thead>
          <tbody>
            {departDates.map((d) => (
              <tr key={d}>
                <DateHeader date={d} scope="row" pointed={pointed?.depart === d} />
                {returnDates.map((r) => {
                  const cell = cells.get(`${d}|${r}`);
                  const requested = d === query.depart_date && r === query.return_date ? "requested" : "";
                  if (r <= d) {
                    return <td key={r} />;
                  }
                  if (d < today) {
                    return <td key={r} title="תאריך היציאה כבר עבר" />;
                  }
                  if (cell === undefined) {
                    return (
                      <td key={r} className={`no-price ${requested}`} title="אין מחיר">
                        ·
                      </td>
                    );
                  }
                  const total = cell.total_amount[tier];
                  const totalNote =
                    total === null
                      ? `אין מחיר למלון ${TIER_NAMES[tier]}`
                      : `${money(total, currency)} עם מלון ${TIER_NAMES[tier]}`;
                  return (
                    <td key={r} className={`price-${priceLevel(cell.flight_amount, sortedPrices)} ${requested}`}>
                      <button
                        type="button"
                        onClick={() => onPick(d, r)}
                        onMouseEnter={() => setPointed({ depart: d, back: r })}
                        onMouseLeave={() => setPointed(null)}
                        onFocus={() => setPointed({ depart: d, back: r })}
                        onBlur={() => setPointed(null)}
                        title={`${nights(cell.nights)}: ${totalNote}`}
                        aria-label={`יציאה ${formatDate(d)}, חזרה ${formatDate(r)}: טיסה ${money(cell.flight_amount, currency)} לאדם, ${nights(cell.nights)}, ${totalNote}`}
                      >
                        {money(cell.flight_amount, currency)}
                        {cell.flight_amount === sortedPrices[0] && <small>הכי זול</small>}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th>{arrow("יציאה מאוחרת יותר", "↓", STEP_DAYS, 0)}</th>
              <td colSpan={returnDates.length}>
                {grid.isPlaceholderData && <span className="updating">טוען...</span>}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
      <div className="grid-footer">
        <ul className="grid-legend" role="list" aria-label="מקרא">
          <li className="price-low">זול</li>
          <li className="price-mid">בינוני</li>
          <li className="price-high">יקר</li>
          <li className="requested">התאריכים שלך</li>
          <li className="no-price">אין מחיר</li>
        </ul>
        {moved && (
          <button type="button" className="btn" onClick={() => setShift({ depart: 0, back: 0 })}>
            חזרה לתאריכים שבחרתם
          </button>
        )}
      </div>
    </section>
  );
}
