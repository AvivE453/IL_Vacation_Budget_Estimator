import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { api, unwrap } from "../api/client";
import SearchCard from "../components/SearchCard";

export default function HistoryPage() {
  const { data, isPending, error } = useQuery({
    queryKey: ["searches"],
    queryFn: () => unwrap(api.GET("/api/v1/searches")),
  });

  if (isPending) {
    return <p className="updating">טוען...</p>;
  }
  if (error) {
    return <p className="error">לא הצלחנו לטעון את החיפושים שלך: {error.message}</p>;
  }

  return (
    <>
      <h1>החיפושים שלי</h1>
      {data.length === 0 ? (
        <p className="card">
          עוד לא חיפשת מהדפדפן הזה. <Link to="/">לחיפוש ראשון</Link>
        </p>
      ) : (
        <>
          <p className="note">המחירים כאן הם מיום החיפוש. לחיצה על חיפוש מריצה אותו שוב, עם המחירים של היום.</p>
          <div className="search-cards">
            {data.map((search) => (
              <SearchCard key={search.search_id} search={search} />
            ))}
          </div>
        </>
      )}
    </>
  );
}
