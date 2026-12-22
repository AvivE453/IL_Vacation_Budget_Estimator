import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";

import { api, type Schemas, unwrap, validationMessages } from "../api/client";
import homePhoto from "../assets/home.webp";
import EstimateResults from "../components/EstimateResults";
import PhotoCredit from "../components/PhotoCredit";
import SearchForm from "../components/SearchForm";
import { useLastSearch } from "../lastSearch";
import { destinationUrl } from "../links";

const HOME_CREDIT = {
  author: "Andrzej Rękas",
  license: "CC BY-SA 4.0",
  source: "https://commons.wikimedia.org/wiki/File:Navagio_Beach._View_of_the_Shipwreck_Beach.jpg",
};

// The form and its results on one page, so the form stays above them for the
// next search.
export default function SearchPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { lastSearch, setLastSearch } = useLastSearch();
  const origins = useQuery({
    queryKey: ["origins"],
    queryFn: () => unwrap(api.GET("/api/v1/origins")),
  });
  const destinations = useQuery({
    queryKey: ["destinations"],
    queryFn: () => unwrap(api.GET("/api/v1/destinations")),
  });

  // A mutation, not a query: it runs only when the form is submitted, and it
  // writes - every estimate is saved to this browser's history.
  const estimate = useMutation({
    mutationFn: (request: Schemas["EstimateRequest"]) => unwrap(api.POST("/api/v1/estimates", { body: request })),
    onSuccess: (response, request) => {
      setLastSearch({ request, response, tier: request.hotel_tier ?? "average" });
      return queryClient.invalidateQueries({ queryKey: ["searches"] });
    },
  });

  const errors = validationMessages(estimate.error);

  return (
    <>
      <div className="hero hero-home">
        <img src={homePhoto} alt="" fetchPriority="high" />
        <PhotoCredit {...HOME_CREDIT} />
        <h1>לאן טסים בתקציב שלך?</h1>
        <p>
          משווים טיסה ומלון ל-{destinations.data ? destinations.data.length : ""} יעדים ביציאה מישראל, ומוצאים את
          החופשה שמתאימה לכיס.
        </p>
      </div>

      {(origins.isPending || destinations.isPending) && <p>טוען...</p>}
      {(origins.error || destinations.error) && (
        <p className="error">לא הצלחנו לטעון את טופס החיפוש: {(origins.error ?? destinations.error)?.message}</p>
      )}
      {origins.data && destinations.data && (
        <SearchForm
          origins={origins.data}
          destinations={destinations.data}
          isSubmitting={estimate.isPending}
          onEstimate={estimate.mutate}
          onViewDestination={(destinationId, request) =>
            navigate(
              destinationUrl(destinationId, {
                ...request,
                currency: request.budget_currency,
                budget: request.budget_amount,
                tier: request.hotel_tier,
              }),
            )
          }
        />
      )}

      {estimate.error && (
        <div className="error" role="alert">
          {errors.length > 0 ? (
            <ul>
              {errors.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          ) : (
            `החיפוש נכשל: ${estimate.error.message}`
          )}
        </div>
      )}

      {/* Hidden while a new search runs or after it failed: they'd pass for its answer. */}
      {lastSearch && !estimate.isPending && !estimate.error && (
        <EstimateResults
          {...lastSearch}
          onTierChange={(tier) => setLastSearch({ ...lastSearch, tier })}
          destinations={destinations.data ?? []}
        />
      )}
    </>
  );
}
