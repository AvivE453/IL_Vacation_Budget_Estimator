import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { changesSince } from "./priceChange";
import { estimate, TODAY } from "./test/fixtures";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${TODAY}T09:00:00Z`) });
});

afterEach(() => {
  vi.useRealTimers();
});

const FOUR_DAYS_AGO = "2026-10-08T09:00:00Z";
const cheaper = estimate({ total_estimate_amount: 900, previous_total_amount: 1000 });
const pricier = estimate({ total_estimate_amount: 1050, previous_total_amount: 1000 });
const steady = estimate({ total_estimate_amount: 1049, previous_total_amount: 1000 });
const added = estimate({ is_new: true });
const otherDates = estimate();

test.each([
  ["each kind is counted", [cheaper, cheaper, pricier, pricier, pricier, added, added, steady, otherDates],
    "2 יעדים הוזלו, 3 יעדים התייקרו, 2 יעדים חדשים ברשימה"],
  ["one of each is singular", [cheaper, pricier, added], "יעד אחד הוזל, יעד אחד התייקר, יעד אחד חדש ברשימה"],
  ["a kind with none is left out", [cheaper, steady], "יעד אחד הוזל"],
  ["small moves are said to be small", [steady, otherDates], "המחירים כמעט לא השתנו"],
])("what changed since the previous search: %s", (_, destinations, summary) => {
  expect(changesSince(FOUR_DAYS_AGO, destinations)).toBe(`מאז החיפוש שלך לפני 4 ימים: ${summary}.`);
});

test("nothing is said without a previous search, or when nothing can be compared to it", () => {
  expect(changesSince(null, [estimate()])).toBeNull();
  expect(changesSince(FOUR_DAYS_AGO, [otherDates])).toBeNull();
});
