import type { Schemas } from "../api/client";
import { destinationPhoto } from "../destinationPhotos";
import {
  cityName,
  dateTime,
  destinationCount,
  formatDate,
  money,
  nights,
  nightsBetween,
  placeName,
  rooms,
  TIER_NAMES,
  travelers,
  whenDone,
} from "../format";
import { alreadyLeft, useSearchAgain } from "../lastSearch";
import PhotoCredit from "./PhotoCredit";

export default function SearchCard({ search }: { search: Schemas["RecentSearch"] }) {
  const searchAgain = useSearchAgain();
  const { cheapest, destination } = search;
  const datesPassed = alreadyLeft(search);
  const pictured = destination ?? cheapest;
  const photo = pictured && destinationPhoto(pictured.iata_code);
  const facts = [
    `${travelers(search.travelers)} ב${rooms(search.rooms)}`,
    `מלון ${TIER_NAMES[search.hotel_tier]}`,
    `תקציב ${money(search.budget_amount, search.budget_currency)}`,
  ];

  return (
    <article className={datesPassed ? "search-card search-card-passed" : "search-card"}>
      <div className={pictured ? "card-photo" : "card-photo card-photo-none"}>
        {photo && (
          <>
            <img src={photo.url} alt="" loading="lazy" />
            <PhotoCredit {...photo} />
          </>
        )}
      </div>
      <div className="search-card-body">
        <span className={destination ? "tag tag-destination" : "tag tag-all"}>
          {destination ? "יעד מסוים" : "כל היעדים"}
        </span>{" "}
        <time className="note" dateTime={search.created_at} title={dateTime(search.created_at)}>
          {whenDone(search.created_at)}
        </time>
        <h2>
          <button type="button" className="card-link" onClick={() => searchAgain(search)}>
            {formatDate(search.depart_date)} – {formatDate(search.return_date)}{" "}
            <small>({nights(nightsBetween(search.depart_date, search.return_date))})</small>
          </button>{" "}
          {datesPassed && <span className="tag tag-missing">התאריכים עברו</span>}
        </h2>
        <p className="note">{facts.join(" · ")}</p>
        {destination ? (
          <p>
            <strong className="search-card-total">{placeName(destination)}</strong>
          </p>
        ) : cheapest ? (
          <p>
            {destinationCount(search.result_count)} בתקציב. הכי זול: {cityName(cheapest)},{" "}
            <strong className="search-card-total">{money(cheapest.estimated_total_amount, search.currency)}</strong>
          </p>
        ) : (
          <p>לא נמצאו יעדים לחיפוש הזה.</p>
        )}
        {datesPassed && <p className="note">לחיצה תפתח את הטופס לבחירת תאריכים חדשים.</p>}
      </div>
    </article>
  );
}
