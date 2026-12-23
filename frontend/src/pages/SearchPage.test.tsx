import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { Schemas } from "../api/client";
import {
  dateGrid,
  DEPART,
  destination,
  estimate,
  estimateResponse,
  origin,
  RETURN,
  tier,
  TODAY,
  trip,
} from "../test/fixtures";
import { renderApp } from "../test/renderApp";
import { server } from "../test/server";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${TODAY}T09:00:00Z`) });
  server.use(
    http.get("/api/v1/origins", () => HttpResponse.json([origin()])),
    http.get("/api/v1/destinations", () =>
      HttpResponse.json([
        destination(),
        destination({
          destination_id: 8,
          city_name: "Rome",
          country_name: "Italy",
          city_name_he: "רומא",
          country_name_he: "איטליה",
        }),
      ]),
    ),
  );
});

afterEach(() => {
  vi.useRealTimers();
});

// Answers POST /estimates with `response`, and keeps the request body it got.
function answerEstimate(response: Schemas["EstimateResponse"] | HttpResponse<Schemas["HTTPValidationError"]>) {
  const sent: Schemas["EstimateRequest"][] = [];
  server.use(
    http.post("/api/v1/estimates", async ({ request }) => {
      sent.push((await request.json()) as Schemas["EstimateRequest"]);
      return response instanceof HttpResponse ? response : HttpResponse.json(response);
    }),
  );
  return sent;
}

const departInput = () => screen.getByLabelText("תאריך יציאה");
const returnInput = () => screen.getByLabelText(/^תאריך חזרה/);
const budgetInput = () => screen.getByLabelText("תקציב");

async function fillDatesAndBudget(user: ReturnType<typeof renderApp>["user"]) {
  // A date input's value can't be typed character by character; clear() + type() sets it whole.
  await screen.findByLabelText("תאריך יציאה");
  await user.clear(departInput());
  await user.type(departInput(), DEPART);
  await user.clear(returnInput());
  await user.type(returnInput(), RETURN);
  await user.clear(budgetInput());
  await user.type(budgetInput(), "8000");
}

async function search(user: ReturnType<typeof renderApp>["user"]) {
  await user.click(screen.getByRole("button", { name: "מצאו לי יעדים" }));
}

test("the form starts at a week's trip two weeks from now, and the return date can't come first", async () => {
  renderApp("/");

  expect(await screen.findByText(/משווים טיסה ומלון ל-2 יעדים/)).toBeVisible();
  expect(departInput()).toHaveValue("2026-10-26");
  expect(returnInput()).toHaveValue("2026-11-02");
  expect(returnInput()).toHaveAttribute("min", "2026-10-27");
  expect(screen.getByText("7 לילות")).toBeVisible();
  expect(screen.getByRole("button", { name: /לאן כדאי לטוס/, pressed: true })).toBeVisible();
});

test("trip-length chips set the return date, and moving the departure keeps the length", async () => {
  const { user } = renderApp("/");
  await screen.findByLabelText("תאריך יציאה");

  await user.click(screen.getByRole("button", { name: "שבועיים" }));
  expect(returnInput()).toHaveValue("2026-11-09");
  expect(screen.getByText("14 לילות")).toBeVisible();

  await user.clear(departInput());
  await user.type(departInput(), DEPART);
  expect(returnInput()).toHaveValue("2026-11-21"); // still 14 nights
});

test("an estimate sends the form as typed values and ranks the results", async () => {
  const sent = answerEstimate(estimateResponse());
  const { user } = renderApp("/");

  await fillDatesAndBudget(user);
  await user.click(screen.getByRole("button", { name: "$ דולר" }));
  await user.click(screen.getByRole("button", { name: /^יוקרתי/ }));
  await search(user);

  // The answer opens on the requested tier - empty for luxury in this answer.
  expect(await screen.findByRole("heading", { name: "לא נמצאו יעדים" })).toBeVisible();
  expect(sent).toEqual([
    {
      origin_iata: "TLV",
      depart_date: DEPART,
      return_date: RETURN,
      budget_amount: 8000, // a number, not the input's "8000"
      budget_currency: "USD",
      hotel_tier: "luxury",
      travelers: 2, // the default: most vacations are for two
      rooms: 1,
    },
  ]);
});

test("the party buttons and a typed number of travelers set the rooms", async () => {
  const sent = answerEstimate(estimateResponse());
  const { user } = renderApp("/");
  await fillDatesAndBudget(user);
  expect(screen.getByRole("button", { name: "זוג", pressed: true })).toBeVisible(); // the default

  await user.click(screen.getByRole("button", { name: "שני זוגות" }));
  expect([screen.getByLabelText("נוסעים"), screen.getByLabelText("חדרים")].map((i) => (i as HTMLInputElement).value)).toEqual(["4", "2"]);

  // Typed by hand: up to four share a room, so six need two.
  await user.clear(screen.getByLabelText("נוסעים"));
  await user.type(screen.getByLabelText("נוסעים"), "6");
  expect(screen.getByLabelText("חדרים")).toHaveValue(2);

  await search(user);
  await screen.findByRole("article");
  expect(sent[0]).toMatchObject({ travelers: 6, rooms: 2 });
});

test("the travelers, rooms and airport are summed up while their fields are closed", async () => {
  const { user } = renderApp("/");
  const options = (await screen.findByText("אפשרויות נוספות")).closest("details")!;
  expect(options).not.toHaveAttribute("open");
  expect(options.querySelector("summary")).toHaveTextContent("2 נוסעים, חדר אחד, יציאה מ-TLV");

  await user.click(screen.getByRole("button", { name: "שני זוגות" }));
  expect(options.querySelector("summary")).toHaveTextContent("4 נוסעים, 2 חדרים, יציאה מ-TLV");
});

test("a rejected value in the closed options opens them, so the user can see what's wrong", async () => {
  const sent = answerEstimate(estimateResponse());
  const { user } = renderApp("/");
  await fillDatesAndBudget(user);
  await user.clear(screen.getByLabelText("חדרים"));
  await search(user);

  expect(screen.getByLabelText("חדרים").closest("details")).toHaveAttribute("open");
  expect(sent).toEqual([]);
});

test("more people than a room for two says the hotel price may be low", async () => {
  answerEstimate(estimateResponse());
  const { user } = renderApp("/");
  await fillDatesAndBudget(user);

  await user.click(screen.getByRole("button", { name: "משפחה 2+2" }));
  await search(user);

  expect(await screen.findByText(/מחיר המלון הוא לחדר לשני מבוגרים/)).toBeVisible();
});

test("each result is a card, cheapest first, with its country and what it saves of the budget", async () => {
  const rome = estimate({ destination_id: 8, city_name: "Rome", city_name_he: "רומא", total_estimate_amount: 3900 });
  answerEstimate(
    estimateResponse({ tiers: { budget: tier([]), average: tier([estimate(), rome]), luxury: tier([]) } }),
  );
  const { user } = renderApp("/");
  await fillDatesAndBudget(user);
  await search(user);

  const cards = await screen.findAllByRole("article");
  expect(screen.getByRole("heading", { name: "2 יעדים בתקציב שלך" })).toBeVisible();
  // In the API's order, which is cheapest first.
  expect(cards.map((card) => within(card).getByRole("heading").textContent)).toEqual(["פריז", "רומא"]);
  expect(cards[0]).toHaveTextContent("הכי זול");
  expect(cards[1]).not.toHaveTextContent("הכי זול");
  // The country comes from the destinations list, the prices from the estimate.
  expect(cards[1]).toHaveTextContent("איטליה");
  expect(cards[1]).toHaveTextContent("3,900 ₪");
  expect(cards[1]).toHaveTextContent("נחסכו 4,100 ₪ מהתקציב");
});

test("switching hotel tier is instant, with no new request", async () => {
  const sent = answerEstimate(estimateResponse());
  const { user } = renderApp("/");
  await fillDatesAndBudget(user);
  await search(user);
  await screen.findByRole("article");

  await user.click(screen.getByRole("button", { name: "מלון חסכוני" }));
  expect(screen.getByRole("article")).toHaveTextContent("מלון חסכוני, 7 לילות: 1,200 ₪");
  expect(screen.getByRole("article")).toHaveTextContent("2,600 ₪1,300 ₪ לאדם");

  await user.click(screen.getByRole("button", { name: "מלון יוקרתי" }));
  expect(screen.queryByRole("article")).not.toBeInTheDocument();
  expect(screen.getByText(/אין יעדים עם מחיר טיסה ומלון בתקציב שלך/)).toBeVisible();
  expect(sent).toHaveLength(1);
});

test("a new search starts on its own hotel tier, not the one picked for the last", async () => {
  answerEstimate(estimateResponse());
  const { user } = renderApp("/");
  await fillDatesAndBudget(user);
  await search(user);
  await screen.findByRole("article");
  await user.click(screen.getByRole("button", { name: "מלון חסכוני" }));

  answerEstimate(estimateResponse({ search_id: 42 }));
  await search(user);

  expect(await screen.findByRole("button", { name: "מלון ממוצע", pressed: true })).toBeVisible();
});

test("coming back from a destination finds the form, the results and the chosen tier, with no new request", async () => {
  const sent = answerEstimate(estimateResponse());
  server.use(
    http.get("/api/v1/destinations/:id/trip", () => HttpResponse.json(trip())),
    http.get("/api/v1/destinations/:id/date-grid", () => HttpResponse.json(dateGrid())),
  );
  const { user } = renderApp("/");
  await fillDatesAndBudget(user);
  await search(user);
  await screen.findByRole("article");
  await user.click(screen.getByRole("button", { name: "מלון חסכוני" }));

  await user.click(await screen.findByRole("link", { name: "לפרטי הטיול: פריז" }));
  await screen.findByRole("heading", { name: "פריז, צרפת" });
  await user.click(screen.getByRole("link", { name: "חיפוש" }));

  expect(await screen.findByRole("article")).toHaveTextContent("מלון חסכוני");
  expect(screen.getByRole("button", { name: "מלון חסכוני", pressed: true })).toBeVisible();
  expect(departInput()).toHaveValue(DEPART);
  expect(returnInput()).toHaveValue(RETURN);
  expect(budgetInput()).toHaveValue(8000);
  expect(sent).toHaveLength(1);

  // The restored form still keeps the trip's length: 7 nights.
  await user.clear(departInput());
  await user.type(departInput(), "2026-12-01");
  expect(returnInput()).toHaveValue("2026-12-08");
});

test("after a failed search the last results are gone, not shown as its answer", async () => {
  answerEstimate(estimateResponse());
  const { user } = renderApp("/");
  await fillDatesAndBudget(user);
  await search(user);
  await screen.findByRole("article");

  server.use(http.post("/api/v1/estimates", () => HttpResponse.json({}, { status: 503 })));
  await search(user);

  expect(await screen.findByRole("alert")).toBeVisible();
  expect(screen.queryByRole("article")).not.toBeInTheDocument();
});

test("when no destination has the exact dates, the nearest ones are shown and said to be", async () => {
  answerEstimate(
    estimateResponse({
      tiers: {
        budget: tier([]),
        average: tier([estimate({ flight_out_date: "2026-11-08" })], { exact_dates_only: false }),
        luxury: tier([]),
      },
    }),
  );
  const { user } = renderApp("/");
  await fillDatesAndBudget(user);
  await search(user);

  expect(await screen.findByRole("article")).toHaveTextContent("תאריכים קרובים: 8.11.2026 – 14.11.2026");
  expect(screen.getByText(/מוצגים התאריכים הקרובים ביותר לכל יעד/)).toBeVisible();
});

test("a repeated search says what changed, only for the hotel tier that was saved", async () => {
  answerEstimate(
    estimateResponse({
      previous_search_at: "2026-10-11T09:00:00Z",
      tiers: {
        budget: tier([estimate()]),
        average: tier([estimate({ previous_total_amount: 4000 })]),
        luxury: tier([]),
      },
    }),
  );
  const { user } = renderApp("/");
  await fillDatesAndBudget(user);
  await search(user);

  expect(await screen.findByText("מאז החיפוש שלך אתמול: יעד אחד הוזל.")).toBeVisible();
  expect(screen.getByRole("article")).toHaveTextContent("ירד ב-500 ₪");

  await user.click(screen.getByRole("button", { name: "מלון חסכוני" }));
  expect(screen.queryByText(/מאז החיפוש שלך/)).not.toBeInTheDocument();
});

test("missing data is told apart from an empty result because of the budget", async () => {
  answerEstimate(
    estimateResponse({
      tiers: {
        budget: tier([], { has_missing_data: true }),
        average: tier([], { has_missing_data: true }),
        luxury: tier([], { has_missing_data: true }),
      },
    }),
  );
  const { user } = renderApp("/");
  await fillDatesAndBudget(user);
  await search(user);

  expect(await screen.findByText(/זה חוסר בנתונים, לא התקציב שלך/)).toBeVisible();
});

test("a 422 shows what's wrong with each field", async () => {
  answerEstimate(
    HttpResponse.json(
      {
        detail: [
          {
            loc: ["body", "budget_amount"],
            msg: "Input should be greater than or equal to 0.01",
            type: "greater_than_equal",
          },
        ],
      },
      { status: 422 },
    ),
  );
  const { user } = renderApp("/");
  await fillDatesAndBudget(user);
  await search(user);

  expect(await screen.findByText("התקציב: Input should be greater than or equal to 0.01")).toBeVisible();
});

test("a failed search says so", async () => {
  server.use(
    http.post("/api/v1/estimates", () =>
      HttpResponse.json({ detail: "Server busy, try again shortly" }, { status: 503 }),
    ),
  );
  const { user } = renderApp("/");
  await fillDatesAndBudget(user);
  await search(user);

  expect(await screen.findByRole("alert")).toHaveTextContent("החיפוש נכשל: HTTP 503");
});

test("a specific destination opens its view instead of ranking every one", async () => {
  const sent = answerEstimate(estimateResponse());
  const tripQueries: URLSearchParams[] = [];
  const saved: unknown[] = [];
  server.use(
    http.post("/api/v1/searches", async ({ request }) => {
      saved.push(await request.json());
      return HttpResponse.json({ search_id: 42 }, { status: 201 });
    }),
    http.get("/api/v1/destinations/:id/trip", ({ request, params }) => {
      tripQueries.push(new URL(request.url).searchParams);
      return HttpResponse.json(
        trip({
          destination: destination({
            destination_id: Number(params.id),
            city_name: "Rome",
            country_name: "Italy",
            city_name_he: "רומא",
            country_name_he: "איטליה",
          }),
        }),
      );
    }),
    http.get("/api/v1/destinations/:id/date-grid", () => HttpResponse.json(dateGrid())),
  );
  const { user } = renderApp("/");
  await fillDatesAndBudget(user);

  await user.click(screen.getByRole("button", { name: /יעד מסוים/ }));
  await user.type(screen.getByLabelText("לאן?"), "רומא, איטליה");
  await user.click(screen.getByRole("button", { name: "הראו את היעד" }));

  expect(await screen.findByRole("heading", { name: "רומא, איטליה" })).toBeVisible();
  expect(Object.fromEntries(tripQueries[0])).toEqual({
    depart_date: DEPART,
    return_date: RETURN,
    origin_iata: "TLV",
    currency: "ILS",
    travelers: "2",
    rooms: "1",
  });
  expect(sent).toEqual([]); // not an estimate of every destination
  expect(saved).toEqual([
    {
      origin_iata: "TLV",
      depart_date: DEPART,
      return_date: RETURN,
      budget_amount: 8000,
      budget_currency: "ILS",
      hotel_tier: "average",
      travelers: 2,
      rooms: 1,
      destination_id: 8,
    },
  ]);
});

test("a destination can be typed in English too", async () => {
  const { user } = renderApp("/");
  await screen.findByLabelText("תאריך יציאה");

  await user.click(screen.getByRole("button", { name: /יעד מסוים/ }));
  await user.type(screen.getByLabelText("לאן?"), "Rome, Italy");

  expect(screen.getByLabelText("לאן?")).toBeValid();
});

test("a destination that isn't on the list can't be searched", async () => {
  const { user } = renderApp("/");
  await screen.findByLabelText("תאריך יציאה");

  await user.click(screen.getByRole("button", { name: /יעד מסוים/ }));
  await user.type(screen.getByLabelText("לאן?"), "Atlantis");

  expect(screen.getByLabelText("לאן?")).toBeInvalid();
  expect((screen.getByLabelText("לאן?") as HTMLInputElement).validationMessage).toBe("בחרו יעד מהרשימה");
});
