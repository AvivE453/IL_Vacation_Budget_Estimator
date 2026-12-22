import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { useNavigate } from "react-router";

import { api, type Schemas, unwrap } from "./api/client";
import { addDays, type HotelTier, nightsBetween, placeName, todayIso } from "./format";
import { destinationUrl } from "./links";

export type LastSearch = {
  request: Schemas["EstimateRequest"];
  response: Schemas["EstimateResponse"];
  tier: HotelTier; // the one shown, which may not be the one requested
};

export type Currency = "ILS" | "USD" | "EUR";
export type Mode = "all" | "destination";

// What the form's inputs hold: always strings, converted to the API's types on submit.
export type FormValues = {
  origin_iata: string;
  destination: string; // the typed or picked "City, Country"
  depart_date: string;
  return_date: string;
  budget_amount: string;
  budget_currency: Currency;
  hotel_tier: HotelTier;
  travelers: string;
  rooms: string;
};

// datesPassed: filled from a past search that couldn't run, until the next submit.
export type SavedForm = { mode: Mode; values: FormValues; datesPassed?: boolean };

// Under "last-search", which createQueryClient keeps for as long as the tab lives.
const RESULTS_KEY = ["last-search", "results"];
export const FORM_KEY = ["last-search", "form"];
const ESTIMATE_KEY = ["estimate"];

// Where a past search that runs again lands: on its answer, not on the form above it.
export const RESULTS_HASH = "#results";

// The last estimate, kept in the query cache rather than in the search page's
// state: opening a destination unmounts that page, and Back should find the
// results still there. Never fetched, since asking again would save the search twice.
export function useLastSearch() {
  const queryClient = useQueryClient();
  const { data } = useQuery<LastSearch>({ queryKey: RESULTS_KEY, queryFn: skipToken });
  return { lastSearch: data, setLastSearch: (search: LastSearch) => queryClient.setQueryData(RESULTS_KEY, search) };
}

// A mutation, not a query: it runs only when asked, and it writes - every estimate is saved to
// this browser's history. Its state is read by key, since a past search starts it on one page
// and the search page shows it.
export function useEstimate() {
  const queryClient = useQueryClient();
  const { setLastSearch } = useLastSearch();
  const { mutate } = useMutation({
    mutationKey: ESTIMATE_KEY,
    // One at a time, so the last one asked for is the last to answer.
    scope: { id: "estimate" },
    mutationFn: (request: Schemas["EstimateRequest"]) => unwrap(api.POST("/api/v1/estimates", { body: request })),
    onSuccess: (response, request) => {
      setLastSearch({ request, response, tier: request.hotel_tier ?? "average" });
      return queryClient.invalidateQueries({ queryKey: ["searches"] });
    },
  });
  // Not useMutationState: it misses an answer that comes between the search page's first render
  // and its subscription, and the page then waits forever.
  const mutations = queryClient.getMutationCache();
  const latest = useSyncExternalStore(
    (onChange) => mutations.subscribe(onChange),
    () => mutations.findAll({ mutationKey: ESTIMATE_KEY }).at(-1)?.state,
  );
  return { estimate: mutate, isPending: latest?.status === "pending", error: latest?.error ?? null };
}

// Opens one destination's view as a search of its own, which is saved to history. Following a
// link to that view isn't a search, so the view itself saves nothing.
export function useViewDestination() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { mutate: save } = useMutation({
    mutationFn: (body: Schemas["DestinationSearchRequest"]) => unwrap(api.POST("/api/v1/searches", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["searches"] }),
  });
  return (destinationId: number, request: Schemas["EstimateRequest"]) => {
    save({ ...request, destination_id: destinationId });
    navigate(
      destinationUrl(destinationId, {
        ...request,
        currency: request.budget_currency,
        budget: request.budget_amount,
        tier: request.hotel_tier,
      }),
    );
  };
}

export function toRequest(values: FormValues): Schemas["EstimateRequest"] {
  return {
    origin_iata: values.origin_iata,
    depart_date: values.depart_date,
    return_date: values.return_date,
    budget_amount: Number(values.budget_amount),
    budget_currency: values.budget_currency,
    hotel_tier: values.hotel_tier,
    travelers: Number(values.travelers),
    rooms: Number(values.rooms),
  };
}

export function inTwoWeeks(): string {
  return addDays(todayIso(), 14);
}

export function alreadyLeft(search: Schemas["RecentSearch"]): boolean {
  return search.depart_date < todayIso();
}

// Runs a past search again with today's prices. One whose dates passed can't run: it only fills
// the form, two weeks from now at the same length, for new dates to be picked.
export function useSearchAgain() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { estimate } = useEstimate();
  const viewDestination = useViewDestination();
  return (search: Schemas["RecentSearch"]) => {
    const depart = alreadyLeft(search) ? inTwoWeeks() : search.depart_date;
    const values: FormValues = {
      origin_iata: search.origin_iata,
      destination: search.destination ? placeName(search.destination) : "",
      depart_date: depart,
      return_date: addDays(depart, nightsBetween(search.depart_date, search.return_date)),
      budget_amount: String(search.budget_amount),
      budget_currency: search.budget_currency as Currency,
      hotel_tier: search.hotel_tier,
      travelers: String(search.travelers),
      rooms: String(search.rooms),
    };
    queryClient.setQueryData<SavedForm>(FORM_KEY, {
      mode: search.destination ? "destination" : "all",
      values,
      datesPassed: alreadyLeft(search),
    });
    if (alreadyLeft(search)) {
      // The last search's answer would pass for this one's.
      queryClient.removeQueries({ queryKey: RESULTS_KEY });
      const mutations = queryClient.getMutationCache();
      mutations.findAll({ mutationKey: ESTIMATE_KEY, status: "error" }).forEach((failed) => mutations.remove(failed));
      navigate("/");
    } else if (search.destination) {
      viewDestination(search.destination.destination_id, toRequest(values));
    } else {
      estimate(toRequest(values));
      navigate(`/${RESULTS_HASH}`);
    }
  };
}
