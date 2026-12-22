import credits from "./photos/credits.json";

// Photos are keyed by airport code: destination ids differ between databases.
// Vite gives each file a hashed name, so browsers can cache it for a year.
const FILES = import.meta.glob<string>("./photos/*.webp", { eager: true, query: "?url", import: "default" });

export type Credit = { author: string; license: string; source: string };

// The licenses require naming the photographer, the license and the source next
// to the photo. All are from Wikimedia Commons, resized, the widest ones cropped.
const CREDITS: Record<string, Credit> = credits;

export function destinationPhoto(iataCode: string): (Credit & { url: string }) | null {
  const url = FILES[`./photos/${iataCode}.webp`];
  const credit = CREDITS[iataCode];
  return url && credit ? { url, ...credit } : null;
}
