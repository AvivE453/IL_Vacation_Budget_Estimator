import type { Schemas } from "./api/client";
import { daysAgo, daysSince, localDate } from "./format";

type Estimate = Schemas["DestinationEstimate"];

// Most prices move a little from day to day; marking every one would mark nothing.
const WORTH_SAYING = 0.05;

// How much the trip's total moved since the previous search: negative when it got cheaper, 0 when
// it barely moved, null when there is nothing to compare it to.
export function priceChange({ total_estimate_amount: now, previous_total_amount: before }: Estimate): number | null {
  if (before === null) {
    return null;
  }
  return Math.abs(now - before) >= before * WORTH_SAYING ? now - before : 0;
}

// "מאז החיפוש שלך לפני 4 ימים: 6 יעדים הוזלו, 3 יעדים התייקרו", or null when nothing here can be
// compared: a first search, or a hotel tier the previous one didn't save.
export function changesSince(previousSearchAt: string | null, destinations: Estimate[]): string | null {
  const changes = destinations.map(priceChange).filter((change) => change !== null);
  const newCount = destinations.filter((d) => d.is_new).length;
  if (previousSearchAt === null || (changes.length === 0 && newCount === 0)) {
    return null;
  }
  const parts = [
    counted(changes.filter((change) => change < 0).length, "יעד אחד הוזל", "יעדים הוזלו"),
    counted(changes.filter((change) => change > 0).length, "יעד אחד התייקר", "יעדים התייקרו"),
    counted(newCount, "יעד אחד חדש ברשימה", "יעדים חדשים ברשימה"),
  ].filter((part) => part !== null);
  const when = daysAgo(daysSince(localDate(previousSearchAt)));
  return `מאז החיפוש שלך ${when}: ${parts.join(", ") || "המחירים כמעט לא השתנו"}.`;
}

function counted(count: number, one: string, many: string): string | null {
  if (count === 0) {
    return null;
  }
  return count === 1 ? one : `${count} ${many}`;
}
