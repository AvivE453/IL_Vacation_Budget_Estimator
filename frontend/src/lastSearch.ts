import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";

import type { Schemas } from "./api/client";
import type { HotelTier } from "./format";

export type LastSearch = {
  request: Schemas["EstimateRequest"];
  response: Schemas["EstimateResponse"];
  tier: HotelTier; // the one shown, which may not be the one requested
};

// Under "last-search", which createQueryClient keeps for as long as the tab lives.
const RESULTS_KEY = ["last-search", "results"];
export const FORM_KEY = ["last-search", "form"];

// The last estimate, kept in the query cache rather than in the search page's
// state: opening a destination unmounts that page, and Back should find the
// results still there. Never fetched, since asking again would save the search twice.
export function useLastSearch() {
  const queryClient = useQueryClient();
  const { data } = useQuery<LastSearch>({ queryKey: RESULTS_KEY, queryFn: skipToken });
  return { lastSearch: data, setLastSearch: (search: LastSearch) => queryClient.setQueryData(RESULTS_KEY, search) };
}
