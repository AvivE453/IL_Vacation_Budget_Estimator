import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { useLocation, useNavigationType } from "react-router";

import { api, unwrap, validationMessages } from "../api/client";
import homePhoto from "../assets/home.webp";
import EstimateResults from "../components/EstimateResults";
import PhotoCredit from "../components/PhotoCredit";
import SearchForm from "../components/SearchForm";
import { RESULTS_HASH, useEstimate, useLastSearch, useViewDestination } from "../lastSearch";

const HOME_CREDIT = {
  author: "Andrzej Rękas",
  license: "CC BY-SA 4.0",
  source: "https://commons.wikimedia.org/wiki/File:Navagio_Beach._View_of_the_Shipwreck_Beach.jpg",
};

// The form and its results on one page, so the form stays above them for the
// next search.
export default function SearchPage() {
  const viewDestination = useViewDestination();
  const { lastSearch, setLastSearch } = useLastSearch();
  const { estimate, isPending, error } = useEstimate();
  const origins = useQuery({
    queryKey: ["origins"],
    queryFn: () => unwrap(api.GET("/api/v1/origins")),
  });
  const destinations = useQuery({
    queryKey: ["destinations"],
    queryFn: () => unwrap(api.GET("/api/v1/destinations")),
  });

  // Once the form is in: it opens above the answer and would push it down.
  const answer = useRef<HTMLDivElement>(null);
  const { hash } = useLocation();
  const openedOnResults = useNavigationType() !== "POP" && hash === RESULTS_HASH;
  const formIsIn = Boolean(origins.data && destinations.data);
  useEffect(() => {
    if (openedOnResults && formIsIn) {
      answer.current?.scrollIntoView();
    }
  }, [openedOnResults, formIsIn]);

  const errors = validationMessages(error);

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
          isSubmitting={isPending}
          onEstimate={estimate}
          onViewDestination={viewDestination}
        />
      )}

      <div ref={answer} className={isPending ? "search-answer-pending" : undefined}>
        {isPending && (
          <p className="updating" role="status">
            מחפשים את המחירים של היום...
          </p>
        )}
        {error && (
          <div className="error" role="alert">
            {errors.length > 0 ? (
              <ul>
                {errors.map((message) => (
                  <li key={message}>{message}</li>
                ))}
              </ul>
            ) : (
              `החיפוש נכשל: ${error.message}`
            )}
          </div>
        )}
        {/* Hidden while a new search runs or after it failed: they'd pass for its answer. */}
        {lastSearch && !isPending && !error && (
          <EstimateResults
            {...lastSearch}
            onTierChange={(tier) => setLastSearch({ ...lastSearch, tier })}
            destinations={destinations.data ?? []}
          />
        )}
      </div>
    </>
  );
}
