import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { FORM_KEY } from "./lastSearch";
import { createQueryClient } from "./queryClient";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

test("the last search outlives a long look at a destination, unlike other unused data", () => {
  const client = createQueryClient();
  client.setQueryData(FORM_KEY, "form");
  client.setQueryData(["trip", 7], "trip");

  vi.advanceTimersByTime(60 * 60 * 1000);

  expect(client.getQueryData(FORM_KEY)).toBe("form");
  expect(client.getQueryData(["trip", 7])).toBeUndefined();
});
