import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { DEPART, destination, estimate, RETURN, TODAY } from "../test/fixtures";
import DestinationCard from "./DestinationCard";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${TODAY}T09:00:00Z`) });
});

afterEach(() => {
  vi.useRealTimers();
});

function renderCard(overrides: Partial<Parameters<typeof DestinationCard>[0]> = {}) {
  render(
    <MemoryRouter>
      <DestinationCard
        estimate={estimate()}
        destination={destination()}
        search={{
          depart_date: DEPART,
          return_date: RETURN,
          origin_iata: "TLV",
          currency: "ILS",
          budget: 8000,
          tier: "average",
          travelers: 2,
          rooms: 1,
        }}
        currency="ILS"
        budget={8000}
        isCheapest={false}
        {...overrides}
      />
    </MemoryRouter>,
  );
  return screen.getByRole("article");
}

test("a card shows the trip's prices, per person too, and what it saves of the budget", () => {
  const card = renderCard();

  expect(screen.getByRole("heading", { name: "פריז" })).toBeVisible();
  expect(card).toHaveTextContent("צרפת");
  expect(card).toHaveTextContent("טיסות הלוך-חזור, 2 נוסעים: 1,400 ₪Air France");
  expect(card).toHaveTextContent("מלון ממוצע, 7 לילות: 2,100 ₪");
  expect(screen.getByText("3,500 ₪")).toBeVisible();
  expect(card).toHaveTextContent("1,750 ₪ לאדם");
  expect(card).toHaveTextContent("נחסכו 4,500 ₪ מהתקציב");
  expect(card).toHaveTextContent("מחיר הטיסה: לפני 2 ימים · מחיר המלון: לפני 3 ימים");
  expect(card).not.toHaveTextContent("הכי זול");
});

test("the card links to the destination with the same search", () => {
  renderCard();

  const url = new URL(screen.getByRole("link", { name: "לפרטי הטיול: פריז" }).getAttribute("href")!, "http://x");
  expect(url.pathname).toBe("/destinations/7");
  expect(Object.fromEntries(url.searchParams)).toEqual({
    depart_date: DEPART,
    return_date: RETURN,
    origin_iata: "TLV",
    currency: "ILS",
    budget: "8000",
    tier: "average",
    travelers: "2",
    rooms: "1",
  });
});

test("without a budget filter there is nothing left to show", () => {
  expect(renderCard({ budget: null })).not.toHaveTextContent("מהתקציב");
});

test("the cheapest destination is marked", () => {
  expect(renderCard({ isCheapest: true })).toHaveTextContent("הכי זול");
});

test.each([
  ["a first search", { previous_total_amount: null }, null],
  ["cheaper by 5%", { total_estimate_amount: 3800, previous_total_amount: 4000 }, "ירד ב-200 ₪"],
  ["cheaper by less", { total_estimate_amount: 3801, previous_total_amount: 4000 }, null],
  ["pricier", { total_estimate_amount: 5000, previous_total_amount: 4000 }, null],
  ["not in the previous results", { is_new: true }, "חדש ברשימה"],
])("a card is tagged only when it got cheaper or is new: %s", (_, change, tag) => {
  const card = renderCard({ estimate: estimate(change) });

  expect(card.querySelector(".tag")?.textContent ?? null).toBe(tag);
});

test("dates other than the requested ones are pointed out", () => {
  renderCard({ estimate: estimate({ flight_return_date: "2026-11-15" }) });

  expect(screen.getByText(/תאריכים קרובים: 7.11.2026 – 15.11.2026/)).toHaveClass("card-warning");
});

test("the requested dates are shown without a warning", () => {
  renderCard();

  expect(screen.getByText(/7.11.2026 – 14.11.2026/)).not.toHaveClass("card-warning");
});

test.each([
  ["fresh prices", { flight_seen_on: "2026-10-05", hotel_price_age_days: 30 }, false],
  ["an old flight price", { flight_seen_on: "2026-10-04", hotel_price_age_days: 30 }, true],
  ["an old hotel price", { flight_seen_on: "2026-10-05", hotel_price_age_days: 31 }, true],
])("the price age is a warning only when a price is old: %s", (_, ages, warns) => {
  renderCard({ estimate: estimate(ages) });

  expect(screen.getByText(/מחיר הטיסה:/).classList.contains("card-warning")).toBe(warns);
});

test("a photo comes with its photographer and license", () => {
  const card = renderCard({ destination: destination({ iata_code: "KRK" }) });

  expect(card.querySelector("img")).toHaveAttribute("src", expect.stringContaining("KRK"));
  expect(screen.getByRole("link", { name: /צילום: FotoCavallo, CC BY 3.0/ })).toHaveAttribute(
    "href",
    expect.stringContaining("commons.wikimedia.org"),
  );
});

test("a destination without a photo still gets a card", () => {
  const card = renderCard({ destination: destination({ iata_code: "PAR" }) });

  expect(card.querySelector("img")).toBeNull();
  expect(card).not.toHaveTextContent("צילום");
});
