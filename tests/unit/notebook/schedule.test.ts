import { describe, expect, it } from "vitest";
import type { NotebookBatchSummary } from "@/types";
import {
  DEFAULT_MACERATION_DAYS,
  addDays,
  daysBetween,
  dueText,
  formatDate,
  formulaStatus,
  isDate,
  localToday,
  maceration,
  macerationDaysFrom,
  nextCheckpoint,
} from "@/lib/notebook/schedule";

const batch = (fields: Partial<NotebookBatchSummary> = {}): NotebookBatchSummary => ({
  mixedOn: "2026-12-01",
  macerationDays: 28,
  checkpoints: [],
  ...fields,
});

describe("dates", () => {
  it.each([
    ["2026-12-13", true],
    ["2024-02-29", true], // leap day
    ["2026-02-29", false],
    ["2026-02-30", false],
    ["2026-13-01", false],
    ["2026-1-01", false],
    ["2026-12-13T00:00:00Z", false],
    ["", false],
    [20261213, false],
    [null, false],
  ])("isDate(%j) is %s", (value, expected) => {
    expect(isDate(value)).toBe(expected);
  });

  it("adds days across months, years and leap days", () => {
    expect(addDays("2026-12-25", 7)).toBe("2027-01-01");
    expect(addDays("2024-02-28", 1)).toBe("2024-02-29");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("counts whole days, ignoring daylight saving changes", () => {
    expect(daysBetween("2026-03-01", "2026-04-01")).toBe(31); // spans a DST change in many places
    expect(daysBetween("2026-12-13", "2026-12-01")).toBe(-12);
  });

  it("uses the viewer's own calendar day for today", () => {
    expect(localToday(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  });

  it("formats a date without shifting it by time zone", () => {
    expect(formatDate("2026-12-01")).toBe("Dec 1, 2026");
    expect(formatDate("2026-12-01", true)).toBe("Dec 1");
  });
});

describe("macerationDaysFrom", () => {
  it.each([
    ["Rest the concentrate 4 weeks before diluting.", 28],
    ["Macerate 2–3 weeks", 21], // the longer end
    ["2 to 6 weeks in a cool dark place", 42],
    ["48 hours", 2],
    ["10 days, then filter", 10],
    ["1 month", 30],
    ["Rest 1.5 weeks", 11],
    ["Leave it for 3 Weeks.", 21],
    ["at least 24 months", 365], // capped at a year
    // A rest before diluting isn't the maceration:
    ["Rest the concentrate 48 hours, then dilute in perfumer's alcohol and macerate 3–4 weeks in a cool, dark place.", 28],
    ["Let it sit 2 days; maceration: 6 weeks", 42],
    ["Rest 2 days, then 3 weeks in the dark", 21], // no maceration named: the longest
    ["After 4 weeks maceration, chill for 24 hours and filter.", 28], // a later step isn't it either
    ["Macerate in a cool, dark place for 5 weeks, then filter.", 35],
    ["Rest 2 days before macerating for 1.5 weeks.", 11],
    ["Macerate 2 weeks. It keeps improving for 3 months.", 14], // the maceration step, not the longest
  ])("%j → %i days", (text, days) => {
    expect(macerationDaysFrom(text)).toBe(days);
  });

  it.each([undefined, "", "until it smells round", "a while"])("falls back to four weeks for %j", (text) => {
    expect(macerationDaysFrom(text)).toBe(DEFAULT_MACERATION_DAYS);
  });
});

describe("nextCheckpoint", () => {
  it("is the first checkpoint without a note, with days until it's due", () => {
    expect(nextCheckpoint(batch(), "2026-12-01")).toEqual({ key: "fresh", label: "Fresh", dueOn: "2026-12-01", daysUntil: 0 });
    expect(nextCheckpoint(batch({ checkpoints: ["fresh"] }), "2026-12-03")).toEqual({ key: "week1", label: "1 week", dueOn: "2026-12-08", daysUntil: 5 });
    expect(nextCheckpoint(batch({ checkpoints: ["fresh", "week1"] }), "2027-01-01")).toMatchObject({ key: "week4", dueOn: "2026-12-29", daysUntil: -3 });
  });

  it("skips a checkpoint that was noted out of order", () => {
    expect(nextCheckpoint(batch({ checkpoints: ["week1"] }), "2026-12-10")?.key).toBe("fresh");
    expect(nextCheckpoint(batch({ checkpoints: ["fresh", "week4"] }), "2026-12-10")?.key).toBe("week1");
  });

  it("is null once every checkpoint has a note", () => {
    expect(nextCheckpoint(batch({ checkpoints: ["fresh", "week1", "week4"] }), "2027-06-01")).toBeNull();
  });
});

describe("maceration", () => {
  it("counts days since mixing, capped at the total", () => {
    expect(maceration(batch(), "2026-12-06")).toEqual({ day: 5, total: 28, done: false, readyOn: "2026-12-29" });
    expect(maceration(batch(), "2026-12-29")).toMatchObject({ day: 28, done: true });
    expect(maceration(batch(), "2027-03-01")).toMatchObject({ day: 28, done: true });
  });

  it("treats a batch dated in the future as day 0", () => {
    expect(maceration(batch({ mixedOn: "2026-12-20" }), "2026-12-13")).toMatchObject({ day: 0, done: false });
  });

  it("is done at once with no maceration", () => {
    expect(maceration(batch({ macerationDays: 0 }), "2026-12-01")).toMatchObject({ day: 0, total: 0, done: true });
  });
});

describe("dueText", () => {
  it.each([
    [0, "due today"],
    [1, "due tomorrow"],
    [5, "due in 5 days"],
    [-1, "overdue by 1 day"],
    [-4, "overdue by 4 days"],
  ])("%i → %s", (days, text) => {
    expect(dueText(days)).toBe(text);
  });
});

describe("formulaStatus", () => {
  it("has no batches yet", () => {
    expect(formulaStatus([], "2026-12-13")).toEqual({ kind: "none", text: "No batches yet" });
  });

  it("puts a due smell first, the most overdue one", () => {
    const status = formulaStatus(
      [batch({ mixedOn: "2026-12-06", checkpoints: ["fresh"] }), batch({ mixedOn: "2026-11-01", checkpoints: ["fresh"] })],
      "2026-12-13"
    );
    expect(status).toEqual({ kind: "due", text: "1 week smell overdue by 35 days" });
  });

  it("is macerating when nothing is due yet", () => {
    expect(formulaStatus([batch({ checkpoints: ["fresh"] })], "2026-12-06")).toEqual({
      kind: "macerating",
      text: "Macerating · day 5 of 28",
      day: 5,
      total: 28,
    });
  });

  it("says when the next smell is due once maceration is over", () => {
    expect(formulaStatus([batch({ macerationDays: 3, checkpoints: ["fresh"] })], "2026-12-05")).toEqual({
      kind: "resting",
      text: "1 week smell due in 3 days",
    });
  });

  it("shows the best rating once every note is in", () => {
    expect(formulaStatus([batch({ checkpoints: ["fresh", "week1", "week4"], bestRating: 4 })], "2027-02-01")).toEqual({
      kind: "resting",
      text: "All notes in · best 4 of 5",
    });
    expect(formulaStatus([batch({ checkpoints: ["fresh", "week1", "week4"] })], "2027-02-01").text).toBe("All notes in");
  });
});
