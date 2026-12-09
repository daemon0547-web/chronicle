import assert from "node:assert/strict";
import { test } from "node:test";
import { formatDate, parseDate, setDateSettings } from "../src/dates";
import { dateKey } from "../src/order";

const fmt = (text: string, readOrder: "DMY" | "MDY" | "YMD", displayFormat: string) => formatDate(text, { readOrder, displayFormat });

test("03/12/26 is read in the chosen order", () => {
  assert.deepEqual(parseDate("03/12/26", "DMY"), { year: 2026, month: 12, day: 3, before: "", after: "" });
  assert.deepEqual(parseDate("03/12/26", "MDY"), { year: 2026, month: 3, day: 12, before: "", after: "" });
  assert.deepEqual(parseDate("03/12/26", "YMD"), { year: 2003, month: 12, day: 26, before: "", after: "" });
  assert.equal(parseDate("03-12-1926", "DMY")?.year, 1926);
});

test("a four-digit year or an impossible month still reads correctly", () => {
  assert.deepEqual(parseDate("1990-05-12", "DMY"), { year: 1990, month: 5, day: 12, before: "", after: "" });
  assert.equal(parseDate("12/25/1990", "DMY")?.month, 12); // 25 cannot be a month
  assert.equal(parseDate("31/02/1990", "MDY"), undefined);
});

test("dates are shown in the chosen format", () => {
  assert.equal(fmt("03/12/26", "DMY", "MMM DD, YYYY"), "Dec 03, 2026");
  assert.equal(fmt("03/12/26", "DMY", "D MMMM YYYY"), "3 December 2026");
  assert.equal(fmt("03/12/26", "MDY", "YYYY-MM-DD"), "2026-03-12");
  assert.equal(fmt("12 May 1990", "DMY", "DD/MM/YYYY"), "12/05/1990");
});

test("partial dates drop the missing parts", () => {
  assert.equal(fmt("1990", "DMY", "MMM DD, YYYY"), "1990");
  assert.equal(fmt("May 1990", "DMY", "MMM DD, YYYY"), "May 1990");
  assert.equal(fmt("05/1990", "DMY", "YYYY-MM-DD"), "1990-05");
});

test("words around a date are kept", () => {
  assert.equal(fmt("c. 1850", "DMY", "MMM D, YYYY"), "c. 1850");
  assert.equal(fmt("abt. 3/12/1850", "DMY", "D MMM YYYY"), "abt. 3 Dec 1850");
});

test("text that is not a date, or the 'as written' format, stays as written", () => {
  assert.equal(fmt("unknown", "DMY", "YYYY-MM-DD"), "unknown");
  assert.equal(fmt("03/12/26", "DMY", ""), "03/12/26");
});

test("sorting follows the reading order", () => {
  setDateSettings({ readOrder: "MDY", displayFormat: "" });
  assert.equal(dateKey("03/12/26"), 20260312);
  setDateSettings({ readOrder: "DMY", displayFormat: "" });
  assert.equal(dateKey("03/12/26"), 20261203);
  assert.equal(dateKey("12/05/1990"), 19900512); // same as before this setting existed
});
