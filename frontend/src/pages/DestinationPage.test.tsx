import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { Schemas } from "../api/client";
import { dateGrid, DEPART, destination, flight, gridCell, RETURN, TODAY, trip } from "../test/fixtures";
import { renderApp } from "../test/renderApp";
import { server } from "../test/server";

const TRIP_URL = `/destinations/7?depart_date=${DEPART}&return_date=${RETURN}&origin_iata=TLV&currency=ILS&tier=average&budget=7500`;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${TODAY}T09:00:00Z`) });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// Answers the trip and date-grid calls; returns the dates each call asked for.
function answer(tripBody: Schemas["Trip"], grid: Schemas["DateGrid"] = dateGrid()) {
  const tripDates: string[] = [];
  const gridDates: string[] = [];
  const datesOf = (url: string) => {
    const query = new URL(url).searchParams;
    return `${query.get("depart_date")} -> ${query.get("return_date")}`;
  };
  server.use(
    http.get("/api/v1/destinations/:id/trip", ({ request }) => {
      tripDates.push(datesOf(request.url));
      return HttpResponse.json(tripBody);
    }),
    http.get("/api/v1/destinations/:id/date-grid", ({ request }) => {
      gridDates.push(datesOf(request.url));
      return HttpResponse.json(grid);
    }),
  );
  return { tripDates, gridDates };
}

function flightCards() {
  return within(screen.getByRole("list", { name: "טיסות" })).getAllByRole("listitem");
}

async function gridTable() {
  return within(await screen.findByRole("table", { name: "מחירי טיסות לפי תאריכים" }));
}

// The grid's prices, without its arrows.
async function gridPrices() {
  return (await gridTable()).getAllByRole("button", { name: /^יציאה \d/ });
}

test("shows every live option with its dates, the hotel, and one flight search", async () => {
  answer(trip());
  renderApp(TRIP_URL);

  expect(await screen.findByRole("heading", { name: "פריז, צרפת" })).toBeVisible();
  expect(screen.getByText(/מחירים עדכניים לתאריכים המדויקים/)).toBeVisible();
  // The summary: the cheapest flight (745) + 7 nights of the average hotel (6300).
  expect(screen.getByText("7,045 ₪")).toBeVisible();
  expect(screen.getByText("(900 ₪ ללילה)")).toBeVisible();
  expect(screen.getByText(/בלי מזוודה/)).toBeVisible();
  const [first, second] = flightCards();
  expect(first).toHaveTextContent("Air Franceטיסה 975");
  // Each leg with the flight's own date, not just its time.
  expect(first).toHaveTextContent("הלוךשבת 7.11, 15:55ישירה · 4:50 שעות");
  expect(first).toHaveTextContent("חזורשבת 14.11, 09:00ישירה · 4:15 שעות");
  expect(first).toHaveTextContent("1,460 ₪ לאדם");
  expect(first).toHaveTextContent("נראה לפני 6 ימים");
  expect(second).toHaveTextContent("הלוךשבת 7.11, 15:55עצירה אחת · 4:50 שעות");
  // One search for all of them: they share their dates.
  expect(screen.getByRole("link", { name: /Aviasales/ })).toHaveAttribute(
    "href",
    "https://www.aviasales.com/search/TLV0711PAR14111",
  );
});

test("for a couple, flights are per traveler and the total is for both", async () => {
  answer(trip());
  renderApp(TRIP_URL.replace("budget=7500", "budget=8000") + "&travelers=2&rooms=1");

  await screen.findByRole("heading", { name: "פריז, צרפת" });
  // 2 x 745 + 6300 (one room) = 7790.
  expect(screen.getByText("7,790 ₪")).toBeVisible();
  expect(screen.getByText("3,895 ₪ לאדם")).toBeVisible();
  expect(flightCards()[0]).toHaveTextContent("1,460 ₪ לאדם"); // the list stays per traveler
});

test("direct-only hides flights with a stop", async () => {
  answer(trip());
  const { user } = renderApp(TRIP_URL);
  await screen.findByRole("heading", { name: "פריז, צרפת" });

  await user.click(screen.getByLabelText("טיסות ישירות בלבד"));

  expect(flightCards()).toHaveLength(1);
  expect(flightCards()[0]).toHaveTextContent("Air France");
});

test("shows the five cheapest flights first, and the rest on request", async () => {
  answer(trip({ flights: [1, 2, 3, 4, 5, 6, 7].map((n) => flight({ price_amount: n * 100 })) }));
  const { user } = renderApp(TRIP_URL);
  await screen.findByRole("heading", { name: "פריז, צרפת" });

  expect(flightCards()).toHaveLength(5);
  expect(flightCards()[4]).toHaveTextContent("500 ₪");

  await user.click(screen.getByRole("button", { name: "הצגת כל 7 הטיסות" }));

  expect(flightCards()).toHaveLength(7);
  expect(screen.queryByRole("button", { name: /הצגת כל/ })).not.toBeInTheDocument();
});

test("five flights are all shown, with no button for more", async () => {
  answer(trip({ flights: [1, 2, 3, 4, 5].map((n) => flight({ price_amount: n * 100 })) }));
  renderApp(TRIP_URL);
  await screen.findByRole("heading", { name: "פריז, צרפת" });

  expect(flightCards()).toHaveLength(5);
  expect(screen.queryByRole("button", { name: /הצגת כל/ })).not.toBeInTheDocument();
});

test("a tier with no hotel price says so", async () => {
  answer(trip());
  const { user } = renderApp(TRIP_URL);
  await screen.findByRole("heading", { name: "פריז, צרפת" });

  await user.click(screen.getByRole("button", { name: "מלון יוקרתי" }));

  expect(screen.getByText("אין לנו מחיר למלון יוקרתי בעיר הזו.")).toBeVisible();
});

test("an unknown tier in the URL falls back to the average hotel", async () => {
  answer(trip());
  renderApp(TRIP_URL.replace("tier=average", "tier=cheap"));

  expect(await screen.findByText("(900 ₪ ללילה)")).toBeVisible();
  expect(screen.getByRole("button", { name: "מלון ממוצע" })).toHaveAttribute("aria-pressed", "true");
});

test.each([
  ["budget=7500", true],
  ["budget=abc", false],
  ["budget=", false],
  ["budget=-5", false],
])("with %s in the URL, the budget is shown: %s", async (budget, shown) => {
  answer(trip());
  renderApp(TRIP_URL.replace("budget=7500", budget));

  const heading = await screen.findByRole("heading", { name: "פריז, צרפת" });
  expect(heading.parentElement!.textContent!.includes("תקציב")).toBe(shown);
});

// Opened by its URL, the page is a POP; the first press of a tier turns it into a REPLACE.
test("choosing a tier leaves the page where it's scrolled", async () => {
  answer(trip());
  const { user } = renderApp(TRIP_URL);
  await screen.findByRole("heading", { name: "פריז, צרפת" });
  const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});

  await user.click(screen.getByRole("button", { name: "מלון חסכוני" }));

  expect(screen.getByRole("button", { name: "מלון חסכוני" })).toHaveAttribute("aria-pressed", "true");
  expect(scrollTo).not.toHaveBeenCalled();
});

test("flights on other dates than asked for are shown with their dates", async () => {
  answer(
    trip({
      source: "collected",
      live_status: "empty",
      exact_dates: false,
      flight_out_date: "2026-11-08",
      flights: [flight({ return_stops: null, outbound_minutes: null, return_minutes: null })],
    }),
  );
  renderApp(TRIP_URL);

  const note = await screen.findByText(/^לא מצאנו טיסות בתאריכים שלך\./);
  expect(note).toHaveTextContent("מוצגות טיסות בתאריכים הקרובים: 8.11.2026 – 14.11.2026.");
  expect(note).toHaveTextContent("בטבלת התאריכים הגמישים למטה אפשר לראות לאילו תאריכים יש מחירים.");
  expect(note).not.toHaveTextContent("נכשל"); // an empty answer isn't a failure
  // No durations on collected prices, and no return stops on ones stored before 2026-10-17.
  const [outbound, back] = flightCards()[0].querySelectorAll(".flight-leg");
  expect(outbound).toHaveTextContent(/^הלוךשבת 7.11, 15:55ישירה$/);
  expect(back).toHaveTextContent(/^חזורשבת 14.11, 09:00$/);
});

test("the flight and hotel searches are for the dates of the flights found, and the whole party", async () => {
  answer(
    trip({
      source: "collected",
      live_status: "empty",
      exact_dates: false,
      flight_out_date: "2026-11-08",
      flight_return_date: "2026-11-15",
      flights: [flight({ depart_date: "2026-11-08", return_date: "2026-11-15" })],
    }),
  );
  renderApp(TRIP_URL + "&travelers=3&rooms=2");
  await screen.findByRole("heading", { name: "פריז, צרפת" });

  expect(screen.getByRole("link", { name: /Aviasales/ })).toHaveAttribute(
    "href",
    "https://www.aviasales.com/search/TLV0811PAR15113",
  );
  // The hotel is for the nights of the flight found, not the ones asked for.
  const hotelLink = screen.getByRole("link", { name: /לחיפוש מלון בפריז/ });
  expect(new URL(hotelLink.getAttribute("href")!).searchParams.get("q")).toBe(
    "hotels in Paris, France from 2026-11-08 to 2026-11-15",
  );
});

test("with no flights at all, it links to a flight and a hotel search for the requested dates", async () => {
  answer(
    trip({
      source: null,
      live_status: "empty",
      exact_dates: false,
      flight_out_date: null,
      flight_return_date: null,
      flights: [],
      currency: "EUR",
    }),
  );
  renderApp(TRIP_URL + "&travelers=2");

  expect(await screen.findByRole("link", { name: /לחיפוש טיסה ב-Aviasales/ })).toHaveAttribute(
    "href",
    "https://www.aviasales.com/search/TLV0711PAR14112",
  );
  const hotelUrl = new URL(screen.getByRole("link", { name: /לחיפוש מלון/ }).getAttribute("href")!);
  expect(hotelUrl.origin + hotelUrl.pathname).toBe("https://www.google.com/travel/search");
  expect(hotelUrl.searchParams.get("q")).toBe(`hotels in Paris, France from ${DEPART} to ${RETURN}`);
  expect(hotelUrl.searchParams.get("curr")).toBe("EUR");
  const note = screen.getByText(/^לא מצאנו טיסות בתאריכים שלך או עד 4 ימים מהם\./);
  expect(note).toHaveTextContent("בטבלת התאריכים הגמישים למטה אפשר לראות לאילו תאריכים יש מחירים.");
});

test.each([
  ["failed", "החיפוש העדכני נכשל."],
  ["off", "החיפוש העדכני כבוי."],
] as const)("a live search that %s says so", async (liveStatus, sentence) => {
  answer(trip({ source: "collected", live_status: liveStatus, exact_dates: true }));
  renderApp(TRIP_URL);

  const note = await screen.findByText(new RegExp(sentence));
  expect(note).toHaveTextContent(`${sentence} המחיר לתאריכים שלך נאסף בחיפוש קודם, וייתכן שהשתנה מאז.`);
});

test("a collected flight for the exact dates isn't introduced as nothing found", async () => {
  answer(trip({ source: "collected", live_status: "empty", exact_dates: true }));
  renderApp(TRIP_URL);

  const note = await screen.findByText(/^המחיר לתאריכים שלך נאסף בחיפוש קודם, וייתכן שהשתנה מאז\./);
  expect(note).not.toHaveTextContent("לא מצאנו");
  expect(note).not.toHaveTextContent("התאריכים הגמישים");
});

test("live prices for the exact dates don't point to the date grid", async () => {
  answer(trip());
  renderApp(TRIP_URL);

  const note = await screen.findByText(/מחירים עדכניים לתאריכים המדויקים/);
  expect(note).not.toHaveTextContent("התאריכים הגמישים");
});

test("past departures in the date grid are unavailable, not offered", async () => {
  // Today is 12.10: a trip on 13.10 shows departures from 10.10 - two already gone.
  answer(
    trip(),
    dateGrid([gridCell("2026-10-10", "2026-10-20", 300), gridCell("2026-10-13", "2026-10-20", 500)]),
  );
  renderApp(TRIP_URL.replace(`depart_date=${DEPART}&return_date=${RETURN}`, "depart_date=2026-10-13&return_date=2026-10-20"));

  // Only the 13.10 cell counts and can be picked; 10.10 has a price but is in the past.
  expect(await gridPrices()).toHaveLength(1);
  expect(screen.queryByRole("button", { name: /יציאה 10.10.2026/ })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: /יציאה 13.10.2026, חזרה 20.10.2026/ })).toHaveTextContent("הכי זול");
  expect(screen.getAllByTitle("תאריך היציאה כבר עבר")).not.toHaveLength(0);
});

test("the date grid shows missing pairs as empty, and a picked cell becomes the search", async () => {
  const { tripDates } = answer(
    trip(),
    dateGrid([
      gridCell(DEPART, RETURN, 1460),
      gridCell("2026-11-04", "2026-11-11", 600),
      // Two nights: the lowest total (1000 + 2 * 900), but not the cheapest flight.
      gridCell("2026-11-10", "2026-11-12", 1000, 2),
    ]),
  );
  const { user } = renderApp(TRIP_URL);

  const table = await gridTable();
  expect(await gridPrices()).toHaveLength(3);
  expect(table.getAllByTitle("אין מחיר")).toHaveLength(46); // the rest of the 7 x 7 pairs
  const cheapest = screen.getByRole("button", { name: /יציאה 4.11.2026, חזרה 11.11.2026: טיסה 600 ₪/ });
  const requested = screen.getByRole("button", { name: /יציאה 7.11.2026, חזרה 14.11.2026/ });
  expect(requested.closest("td")).toHaveClass("requested");
  // Marked by flight price: the cheapest flight, not the shortest trip.
  expect(cheapest).toHaveTextContent("600 ₪הכי זול");
  expect(table.getAllByText("הכי זול")).toHaveLength(1);
  expect(cheapest.closest("td")).toHaveClass("price-low");
  expect(requested.closest("td")).toHaveClass("price-high");
  expect(cheapest).toHaveAttribute("title", "7 לילות: 6,900 ₪ עם מלון ממוצע");

  await user.click(cheapest);

  expect(await screen.findByText(/4.11.2026 – 11.11.2026/)).toBeVisible();
  expect(tripDates).toEqual([`${DEPART} -> ${RETURN}`, "2026-11-04 -> 2026-11-11"]);
});

test("one very expensive date doesn't make the others look cheap", async () => {
  const prices = [100, 110, 120, 130, 140, 900];
  answer(trip(), dateGrid(prices.map((price, i) => gridCell(`2026-11-0${4 + i}`, RETURN, price))));
  renderApp(TRIP_URL);

  const cells = (await gridPrices()).map((button) => button.closest("td")!.className.split(" ")[0]);
  expect(cells).toEqual(["price-low", "price-low", "price-mid", "price-mid", "price-high", "price-high"]);
});

test("pointing at a price lights up its two dates", async () => {
  answer(trip(), dateGrid([gridCell("2026-11-04", "2026-11-11", 600)]));
  const { user } = renderApp(TRIP_URL);
  const table = await gridTable();
  const pointed = () => [...table.getAllByRole("rowheader"), ...table.getAllByRole("columnheader")].filter((th) => th.classList.contains("pointed")).map((th) => th.textContent);

  const [price] = await gridPrices();
  await user.hover(price);
  expect(pointed()).toEqual(["יום ד׳ 4.11", "יום ד׳ 11.11"]);

  await user.unhover(price);
  expect(pointed()).toEqual([]);
});

test("the arrows move the date grid a week, and a button brings it back", async () => {
  const { tripDates, gridDates } = answer(trip(), dateGrid([gridCell(DEPART, RETURN, 1460)]));
  const { user } = renderApp(TRIP_URL);
  await gridTable();

  await user.click(screen.getByRole("button", { name: "חזרה מאוחרת יותר" }));
  await waitFor(() => expect(gridDates.at(-1)).toBe("2026-11-07 -> 2026-11-21"));
  expect(await screen.findByRole("columnheader", { name: /שבת 21.11/ })).toBeVisible();

  await user.click(screen.getByRole("button", { name: "יציאה מאוחרת יותר" }));
  await waitFor(() => expect(gridDates.at(-1)).toBe("2026-11-14 -> 2026-11-21"));

  await user.click(screen.getByRole("button", { name: "חזרה לתאריכים שבחרתם" }));
  await waitFor(() => expect(gridDates.at(-1)).toBe(`${DEPART} -> ${RETURN}`));
  expect(screen.queryByRole("button", { name: "חזרה לתאריכים שבחרתם" })).not.toBeInTheDocument();
  expect(tripDates).toEqual([`${DEPART} -> ${RETURN}`]); // moving the grid never changed the trip
});

// The grid of a trip that leaves today already starts in the past: the arrows must
// still move it - only not to earlier departures.
test("a trip leaving today can still move its date grid later", async () => {
  const { gridDates } = answer(trip(), dateGrid());
  const { user } = renderApp(TRIP_URL.replace(`depart_date=${DEPART}&return_date=${RETURN}`, "depart_date=2026-10-12&return_date=2026-10-19"));
  expect(await screen.findByText(/אין לנו מחירים לתאריכים האלה/)).toBeVisible();

  expect(screen.getByRole("button", { name: "יציאה מוקדמת יותר" })).toBeDisabled(); // all in the past
  for (const name of ["יציאה מאוחרת יותר", "חזרה מאוחרת יותר", "חזרה מוקדמת יותר"]) {
    expect(screen.getByRole("button", { name })).toBeEnabled();
  }

  // A week later: centered on 19.10 for both - not a trip itself, but the grid holds trips.
  await user.click(screen.getByRole("button", { name: "יציאה מאוחרת יותר" }));
  await waitFor(() => expect(gridDates.at(-1)).toBe("2026-10-19 -> 2026-10-19"));
});

test("an unknown destination is not found after one request, without retries", async () => {
  let calls = 0;
  server.use(
    http.get("/api/v1/destinations/:id/trip", () => {
      calls += 1;
      return HttpResponse.json({ detail: "Destination not found" }, { status: 404 });
    }),
    http.get("/api/v1/destinations/:id/date-grid", () => HttpResponse.json({ detail: "x" }, { status: 404 })),
  );
  renderApp(TRIP_URL);

  expect(await screen.findByRole("heading", { name: "היעד לא נמצא" })).toBeVisible();
  expect(calls).toBe(1);
});

test("a link with no dates is not found, without asking the API", () => {
  renderApp("/destinations/7");

  expect(screen.getByRole("heading", { name: "היעד לא נמצא" })).toBeVisible();
});

test("the header shows the city's photo with its credit", async () => {
  server.use(
    http.get("/api/v1/destinations/:id/trip", () =>
      HttpResponse.json(trip({ destination: destination({ iata_code: "KRK" }) })),
    ),
    http.get("/api/v1/destinations/:id/date-grid", () => HttpResponse.json(dateGrid())),
  );
  renderApp(`/destinations/7?depart_date=${DEPART}&return_date=${RETURN}`);

  const header = (await screen.findByRole("heading", { level: 1 })).parentElement!;
  expect(header.querySelector("img")).toHaveAttribute("src", expect.stringContaining("KRK"));
  expect(within(header).getByRole("link", { name: /צילום: FotoCavallo/ })).toBeVisible();
});
