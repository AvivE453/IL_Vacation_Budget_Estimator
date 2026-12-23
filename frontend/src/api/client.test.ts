import { http, HttpResponse } from "msw";
import { describe, expect, test } from "vitest";

import { shouldRetry } from "../queryClient";
import { server } from "../test/server";
import { api, ApiError, unwrap, validationMessages } from "./client";

describe("unwrap", () => {
  test("returns the data of a successful call", async () => {
    server.use(http.get("/api/v1/origins", () => HttpResponse.json([{ iata_code: "TLV" }])));

    await expect(unwrap(api.GET("/api/v1/origins"))).resolves.toEqual([{ iata_code: "TLV" }]);
  });

  // Vite's 502 when the API is down has no body. openapi-fetch's error is then "", or undefined when
  // the length is declared: neither can tell a failure from a success.
  test.each([
    ["no Content-Length", undefined],
    ["Content-Length: 0", { "Content-Length": "0" }],
  ])("throws on an error with an empty body, with %s", async (_name, headers) => {
    server.use(http.get("/api/v1/origins", () => new HttpResponse(null, { status: 502, headers })));

    const error = await unwrap(api.GET("/api/v1/origins")).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 502, message: "HTTP 502" });
  });
});

describe("validationMessages", () => {
  test("names the field, except for a check on the whole request", () => {
    const error = new ApiError(422, {
      detail: [
        {
          loc: ["body", "budget_amount"],
          msg: "Input should be greater than or equal to 0.01",
          type: "greater_than_equal",
        },
        { loc: ["body"], msg: "Value error, return_date must be after depart_date", type: "value_error" },
      ],
    });

    expect(validationMessages(error)).toEqual([
      "התקציב: Input should be greater than or equal to 0.01",
      "Value error, return_date must be after depart_date",
    ]);
  });

  test("is empty for any other error", () => {
    expect(validationMessages(new ApiError(503, { detail: "busy" }))).toEqual([]);
    expect(validationMessages(new Error("network"))).toEqual([]);
  });
});

describe("shouldRetry", () => {
  test.each([
    [new ApiError(503, null), true],
    [new ApiError(502, ""), true],
    [new Error("Failed to fetch"), true],
    [new ApiError(404, null), false],
    [new ApiError(422, null), false],
  ])("%s -> %s", (error, expected) => {
    expect(shouldRetry(0, error)).toBe(expected);
  });

  test("gives up after three retries", () => {
    expect(shouldRetry(2, new ApiError(503, null))).toBe(true);
    expect(shouldRetry(3, new ApiError(503, null))).toBe(false);
  });
});
