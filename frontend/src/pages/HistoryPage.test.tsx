import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { Schemas } from "../api/client";
import { dateGrid, destination, estimateResponse, origin, recentSearch, TODAY, trip } from "../test/fixtures";
import { renderApp } from "../test/renderApp";
import { server } from "../test/server";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${TODAY}T15:00:00Z`) });
});

afterEach(() => {
  vi.useRealTimers();
});

function answerSearches(...searches: Schemas["RecentSearch"][]) {
  server.use(
    http.get("/api/v1/searches", () => HttpResponse.json(searches)),
    // For the search form, which "search again" opens.
    http.get("/api/v1/origins", () => HttpResponse.json([origin()])),
    http.get("/api/v1/destinations", () => HttpResponse.json([destination()])),
  );
}

test("each past search shows what was asked and the cheapest trip it found", async () => {
  answerSearches(
    recentSearch({ search_id: 52 }),
    recentSearch({ search_id: 41, created_at: "2026-10-09T08:00:00Z", result_count: 1 }),
  );
  renderApp("/history");

  const [newest, oldest] = await screen.findAllByRole("article");
  expect(newest).toHaveTextContent("היום, 16:55");
  expect(within(newest).getByRole("heading", { name: "7.11.2026 – 14.11.2026 (7 לילות)" })).toBeVisible();
  expect(newest).toHaveTextContent("2 נוסעים בחדר אחד · מלון ממוצע · תקציב 8,000 ₪");
  expect(newest).toHaveTextContent("30 יעדים בתקציב. הכי זול: פריז, 3,500 ₪");
  expect(newest).toHaveTextContent("כל היעדים");
  expect(newest.querySelector("img")).toHaveAttribute("src", expect.stringContaining("CDG"));
  expect(newest).not.toHaveTextContent("התאריכים עברו");
  expect(oldest.querySelector("time")).toHaveTextContent(/^לפני 3 ימים$/); // no hour
  expect(oldest).toHaveTextContent("יעד אחד בתקציב");
});

test("a search that found nothing says so, and can still run again", async () => {
  answerSearches(recentSearch({ result_count: 0, cheapest: null }));
  renderApp("/history");

  const card = await screen.findByRole("article");
  expect(card).toHaveTextContent("לא נמצאו יעדים לחיפוש הזה.");
  expect(within(card).getByRole("button")).toBeVisible();
});

// Answers POST /estimates with `response`, and keeps the request bodies it got.
function answerEstimates(response: () => Response | Promise<Response>) {
  const sent: unknown[] = [];
  server.use(
    http.post("/api/v1/estimates", async ({ request }) => {
      sent.push(await request.json());
      return response();
    }),
  );
  return sent;
}

async function openSearch(search: Schemas["RecentSearch"]) {
  answerSearches(search);
  const { user } = renderApp("/history");
  await user.click(await screen.findByRole("button", { name: /לילות/ }));
  return user;
}

test("opening a past search runs it again and lands on today's results", async () => {
  const sent = answerEstimates(() => HttpResponse.json(estimateResponse()));
  await openSearch(
    recentSearch({ budget_amount: 2500, budget_currency: "EUR", hotel_tier: "luxury", travelers: 4, rooms: 2 }),
  );

  expect(await screen.findByRole("heading", { name: /יעדים/, level: 2 })).toBeVisible();
  expect(sent).toEqual([
    {
      origin_iata: "TLV",
      depart_date: "2026-11-07",
      return_date: "2026-11-14",
      budget_amount: 2500,
      budget_currency: "EUR",
      hotel_tier: "luxury",
      travelers: 4,
      rooms: 2,
    },
  ]);
  expect(Element.prototype.scrollIntoView).toHaveBeenCalledOnce();
  expect(screen.queryByText(/התאריכים של החיפוש עברו/)).not.toBeInTheDocument();

  // The form above them is that search's too.
  expect(await screen.findByLabelText("תאריך יציאה")).toHaveValue("2026-11-07");
  expect(screen.getByLabelText(/^תאריך חזרה/)).toHaveValue("2026-11-14");
  expect(document.querySelector("input[name=budget_amount]")).toHaveValue(2500);
  expect(screen.getByRole("button", { name: /יורו/ })).toHaveAttribute("aria-pressed", "true");
  expect(document.querySelector("input[name=travelers]")).toHaveValue(4);
  expect(document.querySelector("input[name=rooms]")).toHaveValue(2);
});

test("while a past search runs the page says so, with the form's button waiting", async () => {
  let finish = () => {};
  const finished = new Promise<void>((resolve) => (finish = resolve));
  answerEstimates(async () => {
    await finished;
    return HttpResponse.json(estimateResponse());
  });
  await openSearch(recentSearch());

  expect(await screen.findByRole("status")).toHaveTextContent("מחפשים את המחירים של היום...");
  expect(await screen.findByRole("button", { name: "מחפשים..." })).toBeDisabled();
  finish();
  expect(await screen.findByRole("article")).toBeVisible();
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
});

test("a past search that fails to run says so", async () => {
  answerEstimates(() => HttpResponse.json({}, { status: 503 }));
  await openSearch(recentSearch());

  expect(await screen.findByRole("alert")).toHaveTextContent("החיפוש נכשל: HTTP 503");
});

test("a search leaving today still runs", async () => {
  const sent = answerEstimates(() => HttpResponse.json(estimateResponse()));
  await openSearch(recentSearch({ depart_date: TODAY, return_date: "2026-10-15" }));

  await screen.findByRole("article");
  expect(sent).toMatchObject([{ depart_date: TODAY, return_date: "2026-10-15" }]);
});

test("a search whose dates passed only fills the form, two weeks from now at the same length", async () => {
  const sent = answerEstimates(() => HttpResponse.json(estimateResponse()));
  answerSearches(recentSearch({ depart_date: "2026-10-11", return_date: "2026-10-15" }));
  const { user } = renderApp("/history");
  expect(await screen.findByRole("article")).toHaveTextContent("התאריכים עברו");
  await user.click(screen.getByRole("button", { name: /לילות/ }));

  expect(await screen.findByLabelText("תאריך יציאה")).toHaveValue("2026-10-26");
  expect(screen.getByLabelText(/^תאריך חזרה/)).toHaveValue("2026-10-30");
  expect(sent).toHaveLength(0);
  expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();

  // Why nothing was searched, until something is.
  expect(screen.getByText(/התאריכים של החיפוש עברו/)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "מצאו לי יעדים" }));
  await screen.findByRole("article");
  expect(screen.queryByText(/התאריכים של החיפוש עברו/)).not.toBeInTheDocument();
});

test.each([
  ["results", () => HttpResponse.json(estimateResponse()), "article"],
  ["error", () => HttpResponse.json({}, { status: 503 }), "alert"],
])("a search whose dates passed doesn't open above another search's %s", async (_, response, role) => {
  answerSearches(recentSearch({ depart_date: "2026-10-11", return_date: "2026-10-15" }));
  answerEstimates(response);
  const { user } = renderApp("/");
  await user.click(await screen.findByRole("button", { name: "מצאו לי יעדים" }));
  await screen.findByRole(role);

  await user.click(screen.getByRole("link", { name: "החיפושים שלי" }));
  await user.click(await screen.findByRole("button", { name: /לילות/ }));

  expect(await screen.findByRole("button", { name: "מצאו לי יעדים" })).toBeVisible();
  expect(screen.queryByRole(role)).not.toBeInTheDocument();
});

const rome = destination({
  destination_id: 8,
  city_name: "Rome",
  country_name: "Italy",
  city_name_he: "רומא",
  country_name_he: "איטליה",
  iata_code: "FCO",
});
const romeSearch = (overrides: Partial<Schemas["RecentSearch"]> = {}) =>
  recentSearch({ destination: rome, result_count: 0, cheapest: null, hotel_tier: "luxury", ...overrides });

test("a search for one destination is told apart, and opens that destination's view again", async () => {
  const estimates = answerEstimates(() => HttpResponse.json(estimateResponse()));
  const saved: unknown[] = [];
  const tripQueries: URLSearchParams[] = [];
  answerSearches(romeSearch());
  server.use(
    http.post("/api/v1/searches", async ({ request }) => {
      saved.push(await request.json());
      return HttpResponse.json({ search_id: 42 }, { status: 201 });
    }),
    http.get("/api/v1/destinations/8/trip", ({ request }) => {
      tripQueries.push(new URL(request.url).searchParams);
      return HttpResponse.json(trip({ destination: rome }));
    }),
    http.get("/api/v1/destinations/8/date-grid", () => HttpResponse.json(dateGrid())),
  );
  const { user } = renderApp("/history");

  const card = await screen.findByRole("article");
  expect(card).toHaveTextContent("יעד מסוים");
  expect(card).toHaveTextContent("רומא, איטליה");
  expect(card).not.toHaveTextContent("לא נמצאו יעדים");
  expect(card.querySelector("img")).toHaveAttribute("src", expect.stringContaining("FCO"));

  await user.click(within(card).getByRole("button"));
  expect(await screen.findByRole("heading", { name: "רומא, איטליה" })).toBeVisible();
  expect(screen.getByRole("button", { name: /יוקרתי/, pressed: true })).toBeVisible();
  expect(tripQueries[0].get("depart_date")).toBe("2026-11-07");
  expect(saved).toMatchObject([{ destination_id: 8, depart_date: "2026-11-07", budget_amount: 8000 }]);
  expect(estimates).toHaveLength(0);
});

test("a search for one destination whose dates passed opens the form on that destination", async () => {
  await openSearch(romeSearch({ depart_date: "2026-10-11", return_date: "2026-10-15" }));

  expect(await screen.findByLabelText("לאן?")).toHaveValue("רומא, איטליה");
  expect(screen.getByLabelText("תאריך יציאה")).toHaveValue("2026-10-26");
  expect(screen.getByText(/התאריכים של החיפוש עברו/)).toHaveTextContent('ולחצו על "הראו את היעד".');
});

test("a browser with no searches is pointed to the search form", async () => {
  server.use(http.get("/api/v1/searches", () => HttpResponse.json([])));
  renderApp("/history");

  expect(await screen.findByText(/עוד לא חיפשת מהדפדפן הזה/)).toBeVisible();
});
