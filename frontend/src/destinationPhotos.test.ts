import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

import { destinationPhoto } from "./destinationPhotos";

test("every photo file has its credit, so none is left out or shown without one", () => {
  const codes = readdirSync("src/photos")
    .filter((file) => file.endsWith(".webp"))
    .map((file) => file.replace(".webp", ""));

  expect(codes.length).toBeGreaterThan(0);
  expect(codes.filter((code) => destinationPhoto(code) === null)).toEqual([]);
});

test("every destination in the seed has a photo", () => {
  const [header, ...rows] = readFileSync("../sql/seed/destinations_seed.csv", "utf8").trim().split(/\r?\n/);
  const column = header.split(",").indexOf("iata_code");
  const codes = rows.map((row) => row.split(",")[column]);

  expect(codes.length).toBeGreaterThan(100);
  expect(codes.filter((code) => destinationPhoto(code) === null)).toEqual([]);
});

test("a destination without a photo gives null", () => {
  expect(destinationPhoto("XXX")).toBeNull();
});
