import { expect, type Page, test } from "@playwright/test";

// The data behind these numbers is tests/e2e_data.py: ILS at 0.25 USD,
// Barcelona $300 a seat + $100 a room-night, Rome $250 + $120. The form's
// default party is a couple in one room: 2 seats + 7 nights.
const DEPART = "2030-06-01";
const RETURN = "2030-06-08";

async function fillDatesAndBudget(page: Page) {
  await page.goto("/");
  await page.getByLabel("תאריך יציאה").fill(DEPART);
  await page.getByLabel(/^תאריך חזרה/).fill(RETURN);
  await page.getByLabel("תקציב", { exact: true }).fill("8000");
}

test("an estimate is ranked, saved, and found again in the history", async ({ page }) => {
  await fillDatesAndBudget(page);
  await page.getByRole("button", { name: "מצאו לי יעדים" }).click();

  const cards = page.getByRole("article");
  await expect(cards.nth(0)).toContainText("ברצלונה");
  await expect(cards.nth(0)).toContainText("5,200 ₪"); // 2 x 300 + 7 x 100 = $1300
  await expect(cards.nth(1)).toContainText("רומא");
  await expect(cards.nth(1)).toContainText("5,360 ₪"); // 2 x 250 + 7 x 120 = $1340

  // Luxury: Barcelona 2 x 300 + 7 x 250 = $2350 = 9400 ILS, over the budget.
  await page.getByRole("button", { name: "מלון יוקרתי" }).click();
  await expect(page.getByText(/אין יעדים עם מחיר טיסה ומלון בתקציב שלך/)).toBeVisible();

  await page.getByRole("link", { name: "החיפושים שלי" }).click();
  const search = page.getByRole("article").first();
  await expect(search).toContainText("1.6.2030 – 8.6.2030");
  await expect(search).toContainText("2 יעדים בתקציב. הכי זול: ברצלונה, 5,200 ₪");

  // Opening it runs it again and lands on the results, below the form.
  await search.getByRole("button").click();
  const results = page.getByRole("heading", { name: "2 יעדים בתקציב שלך" });
  await expect(results).toBeInViewport();
  await expect(cards.nth(0)).toContainText("5,200 ₪");

  // Run twice, listed once.
  await page.getByRole("link", { name: "החיפושים שלי" }).click();
  await expect(page.getByRole("article").filter({ hasText: "1.6.2030 – 8.6.2030" })).toHaveCount(1);
});

test("a destination's view falls back to collected data and its date grid picks new dates", async ({ page }) => {
  await fillDatesAndBudget(page);
  await page.getByRole("button", { name: /יעד מסוים/ }).click();
  await page.getByLabel("לאן?").fill("ברצלונה, ספרד");
  await page.getByRole("button", { name: "הראו את היעד" }).click();

  await expect(page.getByRole("heading", { name: "ברצלונה, ספרד" })).toBeVisible();
  // Live search is off in these tests, so the view says so and uses the collected price.
  await expect(page.getByText(/החיפוש העדכני כבוי. המחיר לתאריכים שלך נאסף בחיפוש קודם/)).toBeVisible();
  // The summary for the couple: 2 x $300 + 7 x $100 = $1300 = 5200 ILS.
  await expect(page.getByText("5,200 ₪", { exact: true })).toBeVisible();
  await expect(page.getByText("2,600 ₪ לאדם")).toBeVisible();
  // The flight's own dates on its card (no times: the test data has none).
  const flightCard = page.getByRole("listitem").filter({ hasText: "Arkia" });
  await expect(flightCard.getByText("שבת 1.6", { exact: true })).toBeVisible();
  await expect(flightCard.getByText("שבת 8.6", { exact: true })).toBeVisible();
  // tests/e2e_data.py: seen two days before the run.
  await expect(flightCard).toContainText("נראה לפני 2 ימים");

  await expect(page.getByRole("table", { name: "מחירי טיסות לפי תאריכים" }).getByRole("button", { name: /^יציאה \d/ })).toHaveCount(4);
  // The cheapest flight on file nearby: $210 = 840 ILS, out 3 days later and back a day early.
  await page.getByRole("button", { name: /יציאה 4.6.2030, חזרה 7.6.2030: טיסה 840 ₪/ }).click();

  await expect(page).toHaveURL(/depart_date=2030-06-04&return_date=2030-06-07/);
  await expect(page.getByText(/4.6.2030 – 7.6.2030 \(3 לילות\)/)).toBeVisible();
  await expect(page.getByText("מלון, 3 לילות")).toBeVisible();

  // The search is in the history as it was asked, and opens the same view again.
  await page.getByRole("link", { name: "החיפושים שלי" }).click();
  const search = page.getByRole("article").filter({ hasText: "יעד מסוים" });
  await expect(search).toHaveCount(1);
  await expect(search).toContainText("ברצלונה, ספרד");
  await search.getByRole("button").click();
  await expect(page).toHaveURL(/depart_date=2030-06-01&return_date=2030-06-08/);
  await expect(page.getByRole("heading", { name: "ברצלונה, ספרד" })).toBeVisible();
});

test("the data-quality page shows the gaps", async ({ page }) => {
  await page.goto("/data-quality");

  await expect(page.getByRole("row", { name: /^ברצלונה ספרד/ })).toContainText("היום");
  // Madrid has no data at all in these tests: a gap, not a zero price.
  await expect(page.getByRole("row", { name: /^מדריד ספרד/ })).toContainText("0--");
});

test("a click anywhere on a result's card opens that destination", async ({ page }) => {
  await fillDatesAndBudget(page);
  await page.getByRole("button", { name: "מצאו לי יעדים" }).click();

  // On the photo, far from the button: the link is stretched over the card by CSS.
  await page.getByRole("article").nth(1).click({ position: { x: 100, y: 60 } });

  await expect(page).toHaveURL(/\/destinations\/\d+\?depart_date=2030-06-01/);
  await expect(page.getByRole("heading", { name: "רומא, איטליה" })).toBeVisible();
});

test("a trip opens at its top, and Back returns to the same place in the results", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 }); // a phone: two cards are enough to scroll
  await fillDatesAndBudget(page);
  await page.getByRole("button", { name: "מצאו לי יעדים" }).click();
  const link = page.getByRole("link", { name: "לפרטי הטיול: רומא" });
  // The web font changes the page's height when it arrives: measure after it.
  await page.evaluate(() => document.fonts.ready);
  // Hovering scrolls to the card and waits for its lift to end; a click on a moving card scrolls again.
  await link.hover();
  const scrolled = await page.evaluate(() => window.scrollY);
  expect(scrolled).toBeGreaterThan(500);

  await link.click();
  await expect(page.getByRole("heading", { name: "רומא, איטליה" })).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  await page.goBack();
  await expect(page.getByRole("article")).toHaveCount(2);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(scrolled);

  // Now the trip is in the cache and shows at once, with no short "loading" page to scroll up.
  await link.click();
  await expect(page.getByRole("heading", { name: "רומא, איטליה" })).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});
