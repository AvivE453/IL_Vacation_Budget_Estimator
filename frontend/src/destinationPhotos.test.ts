import { readdirSync } from "node:fs";
import { expect, test } from "vitest";

import { destinationPhoto } from "./destinationPhotos";

test("every photo file has its credit, so none is left out or shown without one", () => {
  const codes = readdirSync("src/photos").map((file) => file.replace(".webp", ""));

  expect(codes.length).toBeGreaterThan(0);
  expect(codes.filter((code) => destinationPhoto(code) === null)).toEqual([]);
});

test("a destination without a photo gives null", () => {
  expect(destinationPhoto("XXX")).toBeNull();
});
