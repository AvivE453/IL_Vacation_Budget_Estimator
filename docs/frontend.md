# Frontend

A React 19 + TypeScript app in [frontend/](../frontend/), built with [Vite](https://vite.dev/).
The interface is Hebrew and right to left. It reads and writes everything through the JSON API
([api.md](api.md)); it never talks to the database.

```bash
cd frontend
npm ci              # the exact versions in package-lock.json
npm run dev         # http://localhost:5173 - needs the API running on :8000
npm run build       # tsc type check, then vite build into dist/ (what CI runs)
npm run gen:api     # after api/openapi.json changes: regenerates src/api/schema.d.ts
```

## Tools

- **Vite** serves the source files in development and bundles them into `dist/` for a build.
  Its dev server **proxies `/api` to the API** ([vite.config.ts](../frontend/vite.config.ts)), so
  the page and the API share one origin: no CORS setup, and the `session_id` cookie is sent as is.
  `API_URL` points the proxy elsewhere (the end-to-end tests use it).
- **TypeScript** runs in `strict` mode with `noEmit`: `tsc` only checks, and Vite strips the
  types without checking them, which is why `npm run build` runs `tsc` first.
  [src/vite-env.d.ts](../frontend/src/vite-env.d.ts) loads Vite's own types, which declare
  `.css` imports: without it, an editor whose newer TypeScript checks side-effect imports
  (`noUncheckedSideEffectImports`) flags `import "./styles.css"`.
- **Versions are pinned.** Node is in [frontend/.nvmrc](../frontend/.nvmrc) (22.14.0, read by CI
  too), which keeps React Router on 7.x (8 needs Node 22.22). TypeScript stays on `~5.9`:
  TypeScript 7 has no JavaScript API, which `openapi-typescript` needs.
- **Five runtime dependencies**: `react`, `react-dom`, `react-router`, `@tanstack/react-query`
  and `openapi-fetch`. Everything else is a build or test tool.

## Files

| Path | What it holds |
|---|---|
| `index.html` | The page Vite starts from: `<html lang="he" dir="rtl">`, an empty `#root`, the Rubik font |
| `src/main.tsx` | Mounts the app: `StrictMode` → `QueryClientProvider` → `BrowserRouter` → `App` |
| `src/App.tsx` | The routes |
| `src/Layout.tsx` | The header and menu every page shares; the page renders into its `<Outlet />` |
| `src/pages/` | One component per route |
| `src/components/` | The parts the pages use: the search form, the results, the cards (a destination, a flight, a past search), the date grid, the age tag, a photo's credit |
| `src/api/` | The typed client (`client.ts`) and the generated types (`schema.d.ts`) |
| `src/queryClient.ts` | The query cache, its retry rule, and what it keeps until the page is reloaded |
| `src/lastSearch.ts` | Running a search, keeping the last one, and running a past one again |
| `src/priceChange.ts` | What changed since the same search was last run |
| `src/format.ts`, `src/links.ts` | Formatting (dates, money, Hebrew counts and names), the destination view's URL, and the links to Aviasales and Google Hotels |
| `src/photos/`, `src/destinationPhotos.ts` | The destinations' photos, named by airport code, and each one's credit |
| `src/assets/home.webp` | The search page's header photo; its credit is in `SearchPage.tsx` |
| `src/styles.css` | All the styling |
| `src/test/`, `*.test.ts(x)`, `e2e/` | Component tests (Vitest) and end-to-end tests (Playwright) |

## Routes

| Path | Page | API calls |
|---|---|---|
| `/` | `SearchPage`: the form, then the ranked results | `GET /origins`, `GET /destinations`, `POST /estimates`, or `POST /searches` for one destination |
| `/destinations/:destinationId?depart_date=…` | `DestinationPage`: one destination's flights, hotel and date grid | `GET /destinations/{id}/trip`, `GET /destinations/{id}/date-grid` |
| `/history` | `HistoryPage`: this browser's last 20 different searches | `GET /searches`; pressing one runs it, with the same calls as the form |
| `/data-quality` | `DataQualityPage`: coverage per destination, collection per day. Linked from the README only: it's about the project, not for planning a trip | `GET /data-quality` |
| anything else | `NotFoundPage` | — |

Routing happens in the browser: a `Link` changes the URL without loading a new page, so the
query cache survives navigation. A path segment from `useParams` is always a string, so
`DestinationPage` converts its id with `Number()` and treats anything that isn't an integer as not
found, without asking the API.

## Talking to the API

```
Pydantic models  →  api/openapi.json  →  src/api/schema.d.ts  →  api.GET("/api/v1/...")
```

- **The types are generated**, not written by hand ([api.md](api.md#the-contract-with-the-frontend)).
  `schema.d.ts` is keyed by path and method, so `api.POST("/api/v1/estimates", { body })` is
  checked against the API's own model: a wrong path, a missing field or a misread response is a
  build error. `Schemas["Trip"]` is shorthand for a model's type.
- **[client.ts](../frontend/src/api/client.ts)** creates the client with `openapi-fetch`, which
  serializes the body to JSON and parses the response. It doesn't throw on an error status; it
  returns `{ data }` or `{ error }`. `unwrap()` turns that into a value or a thrown `ApiError`
  (status + body), which is what TanStack Query expects. It checks the status, not `error`: for an
  empty body (Vite's 502 when the API is down) `openapi-fetch` gives `""` or `undefined`.
- **JSON types**: a date arrives as a `"YYYY-MM-DD"` string and stays one, so dates are compared
  as strings (that order is the calendar order); `None` arrives as `null`.
- **A 422** becomes one message per rejected field: `validationMessages()` names the field in
  Hebrew (`FIELD_NAMES`, one entry per field of `EstimateRequest`) and keeps the API's message.
  A check on the whole request (return before departure) has no field and stands alone. The
  form's own HTML checks (`required`, `min`, `max`) catch nearly all of these first.

## Server data: TanStack Query

Every request goes through `useQuery` (read) or `useMutation` (write); there is no `fetch` in a
`useEffect`. The cache handles loading and error state, deduplication, out-of-order answers and
retries.

- **`queryKey` is the data's identity**, and holds everything the request depends on:
  `["trip", destinationId, query]` refetches when the dates change, and an answer that arrives
  late is stored under its own key instead of overwriting the current one.
  Keys: `origins`, `destinations`, `searches`, `trip`, `date-grid`, `data-quality`.
- **Estimates are a mutation**: they run on submit and save a search. On success,
  the answer goes into the cache as the last search, and `invalidateQueries(["searches"])` marks the
  history stale. `useEstimate` ([lastSearch.ts](../frontend/src/lastSearch.ts)) reads the mutation's state by
  its key, because a past search starts it on one page and the search page shows it.
  Mutations never retry, so a failed `POST` can't save the same search twice.
- **Retries** ([queryClient.ts](../frontend/src/queryClient.ts)): queries retry up to three
  times (1, 2, 4 s apart), except on a status under 500 - a 404 or 422 fails the same way again.
- **The destination view's trip** has `staleTime: Infinity` (it's a live Travelpayouts search; no
  refetch on window focus) and, like the date grid, `placeholderData: keepPreviousData`: the last
  answer stays on screen, marked as updating, until the next one arrives.

## Where state lives

| State | Where | Why there |
|---|---|---|
| Server data | The query cache | Shared by every component that asks, kept across navigation |
| The destination view's search (dates, origin, currency, party, tier, budget) | The URL (`useSearchParams`) | A refresh, the Back button and a shared link all show the same trip |
| Form inputs, search mode | `useState` in `SearchForm` | Local to the form until submit, which also puts them in the cache |
| The trip length while dates are typed | `useRef` in `SearchForm` | Remembered between renders, never shown |
| The last search: the form as submitted, the results, the tier shown | The query cache (`last-search`, [lastSearch.ts](../frontend/src/lastSearch.ts)) | Opening a destination unmounts the search page; Back finds it all there, with no new request. A page refresh clears it |
| "Direct flights only", whether all the flights are shown, the date grid's offset | `useState` | How the view is shown, not part of the trip |

Values read from the URL come from outside the app. The API checks what it's sent; the two it never
sees are checked in the page: an unknown `tier` falls back to `average`, and a `budget` that isn't a
positive number isn't shown. A component given a `key` is rebuilt when the key changes: `DateGrid` gets the trip's dates (a picked cell re-centers the grid).

`Layout` scrolls to the top when a link opens another page, not when a tier or a date picked on the
same page changes its URL. Back and Forward are left to the browser,
which returns to where the page was scrolled: the results are in the cache, so they're there to scroll to.

## The search page

- **[SearchForm](../frontend/src/components/SearchForm.tsx)** has two modes. "Where can I go?"
  posts an estimate. "A specific destination" picks one from a `datalist` (Hebrew names, matched
  in English too; `setCustomValidity` blocks submitting until a listed one is chosen) and opens
  its view by URL, saving the search to the history on the way.
- The form opens on a week's trip leaving in two weeks: a search for today finds few flights that
  haven't left yet.
- All inputs are controlled and hold strings; `handleSubmit` converts them once. Moving the
  departure keeps the trip's length. Party buttons set travelers and rooms together; typing a
  traveler count sets rooms to one per four people. The budget's number field and slider share
  one value. Switching the currency doesn't convert the amount.
- **"More options"** (a `<details>`) holds the airport and the exact travelers and rooms, summed up in
  its title while closed. A value rejected inside it opens it (`onInvalidCapture`): the browser can't
  point at a hidden field, and the search button would seem to do nothing.
- **[EstimateResults](../frontend/src/components/EstimateResults.tsx)** shows the request that
  was sent, kept with its answer as the last search, not the form's current values. Each destination is
  a card that links to the destination view with the same search. An empty list says why: missing data
  (`has_missing_data`: not the budget's fault), or nothing within budget. With no exchange rate for the
  currency, amounts are in USD and nothing is filtered.
- **What changed since the same search was last run**, on an earlier day
  ([priceChange.ts](../frontend/src/priceChange.ts)): a line above the cards counts the destinations that got
  cheaper, got pricier or are new, and a card is tagged when it got cheaper or is new. A change under 5%
  isn't mentioned, since most prices move a little every day and marking every card would mark none. A
  new one is "new in the list", not "new in your budget": it may have had no price last time. The API
  compares only the hotel tier that was searched, so the other two show nothing.
- **[DestinationCard](../frontend/src/components/DestinationCard.tsx)**: the photo, the flights, the
  hotel, the total and how much of the budget it saves. The prices' ages turn amber by the same limits as
  `AgeTag`. The country and the airport code come from the destinations list, since an estimate
  doesn't carry them. The card has one link to the trip, stretched over it by CSS (`.card-link::after`);
  the photo's credit sits above it, so it stays clickable.
- **Photos** are from Wikimedia Commons under free licenses that require a credit next to the photo.
  To add one, put `src/photos/<airport code>.webp` (about 720x480) and its entry in
  `src/photos/credits.json`. Tests fail on a photo without a credit, and on a destination in the seed
  without a photo; if one is missing anyway, the card shows a plain blue background.

## Past searches

- **[HistoryPage](../frontend/src/pages/HistoryPage.tsx)** shows a
  [card](../frontend/src/components/SearchCard.tsx) per search: what was asked, how many destinations
  it found and the cheapest, with its photo and the price found that day, converted at today's exchange
  rate. A search for one destination has its own tag, and shows that destination instead.
- **The whole card is one button** that runs the search again with today's prices (`useSearchAgain` in
  [lastSearch.ts](../frontend/src/lastSearch.ts)): it fills the form, starts the estimate and opens
  `/#results`, where the search page scrolls past the form to the answer. That saves another search,
  and the API lists a repeated search once. For one destination it opens that destination's view, as
  the form does (`useViewDestination`, which also saves the search; the view itself saves nothing, since
  results and shared links open it too).
- **Dates that already passed** can't be searched: the card says so, and only opens the form, moved to
  two weeks from now at the same length, with a message to pick new dates (`datesPassed`, until the next
  submit). The last results are cleared.

## The destination view

- **[DestinationPage](../frontend/src/pages/DestinationPage.tsx)**: a header with
  the city's photo beside the text (above it on a phone), a summary (the cheapest
  flight for the whole party plus the hotel for the chosen tier), where the
  flights come from (live, collected for these dates, collected for the nearest ones, or none; a live
  search that failed or is off is mentioned, an empty one isn't), the tier buttons, and a
  [card](../frontend/src/components/FlightCard.tsx) per flight option (the five cheapest, and a button
  for the rest), with a "direct flights only" filter. The summary always uses the cheapest flight, filter or not.
- **Search links** ([links.ts](../frontend/src/links.ts)), since nothing is booked here: a hotel
  search on Google Hotels for the nights of the flights found, and a flight search on Aviasales,
  one for the whole list, since its flights share their dates. With no flights, both are for the
  requested dates. Google documents no link
  format: the dates go in the search text, and the number of guests can't be passed.
- **[DateGrid](../frontend/src/components/DateGrid.tsx)**: departure dates down the side, return
  dates across, 3 days each way. Each cell is the cheapest of the flights last seen for its dates, per traveler, marked
  cheap, average or expensive by its rank in the grid (thirds), so one very expensive date doesn't
  make the rest look cheap. It's the flight price, not the total, which would rank the shortest
  trips first. A dot is missing data; past departures and returns before the departure are blank.
  Pointing at a price lights up its two dates. The arrows above and below the departure dates, and at
  both ends of the return dates, move them a week while the grid still holds a possible trip; picking a
  cell makes it the search. On a phone the grid scrolls sideways and the departure dates stay in place.
- **[AgeTag](../frontend/src/components/AgeTag.tsx)**: "seen N days ago", amber once a flight
  price is over 7 days old or a hotel price over 30, or when the age is unknown.

## Hebrew and right to left

- `dir="rtl"` on `<html>` sets the direction for the whole page, and the CSS uses logical
  properties (`padding-inline-start`, `text-align: start`), so nothing assumes left or right.
- **Mixed Hebrew and English in one sentence**: the browser lays out English and numbers left to
  right, and a number right after an English code joins its run. So the trip sentence puts the
  origin last - "7.11.2026 – 14.11.2026 (7 לילות), 2 נוסעים בחדר אחד, יציאה מ-TLV, תקציב …":
  with `TLV` earlier, the screen read "יציאה מ-14.11.2026" or "יציאה מ-2".
- **Names**: `cityName()` / `countryName()` show the Hebrew name and fall back to the English one
  when the seed has none (the `*_he` columns are nullable; see [database.md](database.md)).
- **[format.ts](../frontend/src/format.ts)**: dates as Israel writes them (`7.11.2026`,
  `שבת 7.11` with the weekday), whole-unit money (`8,000 ₪`), and counts with their Hebrew
  singular (`לילה אחד`, `יעד אחד`). Today is the browser's local date, not
  `toISOString()`'s UTC one, which in Israel is still yesterday until 02:00 or 03:00. Date
  arithmetic runs in UTC so a daylight-saving change can't shift a day.
- The text is Hebrew in the components themselves; there is no translation layer. The API's
  validation messages stay in English.

## Styling and accessibility

- One stylesheet, [styles.css](../frontend/src/styles.css), with the colors as variables on
  `:root`: navy on warm sand, for text and (as `--accent`) for what to press or is chosen; green only
  for good news about a price (money saved, a drop, a fresh one, a cheap date), burnt orange for errors. The photos bring the
  rest of the color. The search form is a grid of four columns, two on a phone; wide tables scroll
  sideways on a narrow screen; media queries adjust the headers, form, buttons and flight cards to it.
- **The header is sticky**: it stays at the top while the page scrolls, on one row down to a 360px
  screen. `scroll-padding-top` keeps a field the browser scrolls to from hiding under it.
- **A chosen button is styled by `[aria-pressed="true"]`**, the same attribute that tells a
  screen reader it's pressed, so the two can't disagree. Button groups have `role="group"` and a
  name, every input a label, and every date-grid cell an `aria-label` with its dates and prices
  (color is never the only signal).
- **Text contrast meets WCAG AA (4.5:1)**, the search button's white on `--accent` included
  (11:1).
  On the search page's photo a dark layer does that for the white text; check the contrast again
  after changing the photo, on narrow screens too.
- A failed search's message has `role="alert"`, so a screen reader announces it.
- The component tests find elements by role and name, the way a screen reader does, so a missing
  label breaks a test.

## Tests

```bash
npm test               # Vitest: components in jsdom, the API answered by MSW
npx playwright test    # end to end in Chrome, against the real API and a separate database
```

The component tests render the whole app at a URL ([src/test/renderApp.tsx](../frontend/src/test/renderApp.tsx))
with the time zone pinned to `Asia/Jerusalem`, so local-versus-UTC date bugs show up on any
machine. How both kinds are set up: [testing.md](testing.md).

## Known limitations

- **No error boundary**: an error thrown while rendering blanks the whole page.
