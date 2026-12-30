import { describe, expect, it } from "vitest";
import { sizeRank } from "./sizeOrder";

describe("sizeRank", () => {
  it.each([
    ["XXL,S,XL,3XL,L,M", "S,M,L,XL,XXL,3XL"],
    ["42,38,40.5,100,40", "38,40,40.5,42,100"],
    ["Free,L/XL,40,S/M,S,L", "S,S/M,L,L/XL,40,Free"],
  ])("orders %s from smallest to largest", (input, expected) => {
    expect(input.split(",").sort((a, b) => sizeRank(a) - sizeRank(b)).join(",")).toBe(expected);
  });
});
