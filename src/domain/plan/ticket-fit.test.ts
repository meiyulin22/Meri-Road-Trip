import assert from "node:assert/strict";
import test from "node:test";

import type { PlanDay, PlanDraft } from "./plan-draft";
import { fitDaysToTickets } from "./ticket-fit";
import type { TransferLeg } from "./transfer-legs";

const day = (number: number, city: string, stops: [string, "morning" | "afternoon" | "evening"][], arrivingFrom: string | null = null): PlanDay => ({
  day: number, date: null, province: "甘肃省", city, arrivingFrom, focus: null, theme: null,
  stops: stops.map(([spotId, slot]) => ({ spotId, slot, anchor: null })),
});
const flight = (flightNo: string, departs: string, arrives: string) => ({
  flightNo, fromAirport: "北京首都", toAirport: "敦煌", departs, arrives, arriveDayOffset: 0, durationMinutes: 300,
  cabin: "经济舱", price: 900, seatsLeft: 9, charges: null, stopCity: null, codeshare: false,
});
const flightLeg = (kind: TransferLeg["kind"], dayNumber: number, departs: string, arrives: string): TransferLeg => ({
  kind, day: dayNumber, from: "北京", to: "敦煌市", estimate: { status: "estimated", distanceKm: 1800, durationMinutes: 1440, path: [] },
  flights: { queriedDate: "2026-12-08", checkedAt: "2026-11-30T08:00:00.000Z", options: [flight("MU2102", departs, arrives)] },
  recommendation: { mode: "flight", trainCode: null, flightNo: "MU2102", reason: "", by: "agent" },
});
const draft = (days: PlanDay[], transfers: TransferLeg[]): PlanDraft => ({
  mode: "full", totalDays: days.length, route: { source: "agent", cities: [], omitted: [] }, days, conflicts: [], unverified: [], transfers,
  legs: [{ day: 1, fromSpotId: "mogao", toSpotId: "museum", distanceKm: 3, durationMinutes: 10, path: [[1, 1], [2, 2]] }],
});

test("landing at 15:45: the morning sight moves to the afternoon only if the day still has room, else leaves; the evening stays", () => {
  const { draft: fitted, fits } = fitDaysToTickets(draft(
    [day(1, "酒泉市", [["mogao", "morning"], ["museum", "afternoon"], ["market", "evening"]])],
    [flightLeg("outbound", 1, "08:00", "15:45")],
  ));
  // Ready at 16:45: past the afternoon, so only the evening is left; a sight never moves into the evening.
  assert.deepEqual(fitted.days[0].stops.map(({ spotId, slot }) => [spotId, slot]), [["market", "evening"]]);
  assert.deepEqual(fits, [{ day: 1, arrives: "15:45", departs: null, moved: [], dropped: ["mogao", "museum"] }]);
  // The drive leg between two stops that are gone goes too.
  assert.deepEqual(fitted.legs, []);
});

test("landing at 12:55 moves the morning sight into the afternoon", () => {
  const { draft: fitted, fits } = fitDaysToTickets(draft(
    [day(1, "大理白族自治州", [["erhai", "morning"], ["town", "afternoon"]])],
    [flightLeg("outbound", 1, "08:30", "12:55")],
  ));
  assert.deepEqual(fitted.days[0].stops.map(({ spotId, slot }) => [spotId, slot]), [["erhai", "afternoon"], ["town", "afternoon"]]);
  assert.deepEqual(fits[0].moved, ["erhai"]);
});

test("a flight home at 15:40 brings the afternoon sight into the morning; a day that fits stays as it was", () => {
  const home = { ...flightLeg("return", 2, "15:40", "19:00"), from: "敦煌市", to: "北京" };
  const { draft: fitted, fits } = fitDaysToTickets(draft(
    [day(1, "酒泉市", [["mogao", "morning"]]), day(2, "酒泉市", [["dune", "morning"], ["spring", "afternoon"]])],
    [flightLeg("outbound", 1, "06:00", "08:30"), home],
  ));
  assert.deepEqual(fitted.days.map(({ stops }) => stops.map(({ spotId, slot }) => `${spotId}:${slot}`)), [["mogao:morning"], ["dune:morning", "spring:morning"]]);
  assert.deepEqual(fits, [{ day: 2, arrives: null, departs: "15:40", moved: ["spring"], dropped: [] }]);
  // Nothing to change: the same draft, no fits.
  const calm = draft([day(1, "酒泉市", [["mogao", "afternoon"]])], [flightLeg("outbound", 1, "06:00", "08:30")]);
  assert.equal(fitDaysToTickets(calm).draft, calm);
});

test("an overnight train clears the day it rides and fits the day it arrives", () => {
  const train: TransferLeg = {
    kind: "outbound", day: 1, from: "北京", to: "敦煌市", estimate: { status: "estimated", distanceKm: 1800, durationMinutes: 1440, path: [] },
    trains: { queriedDate: "2026-12-08", reference: false, checkedAt: "2026-11-30T08:00:00.000Z", options: [{
      code: "Z69", from: "北京西", to: "敦煌", departs: "18:00", arrives: "11:30", arriveDayOffset: 1, durationMinutes: 1050, seats: [],
    }] },
    recommendation: { mode: "train", trainCode: "Z69", flightNo: null, reason: "", by: "agent" },
  };
  const { draft: fitted } = fitDaysToTickets(draft(
    [day(1, "酒泉市", [["mogao", "morning"]]), day(2, "酒泉市", [["dune", "morning"], ["spring", "afternoon"]])], [train]));
  assert.deepEqual(fitted.days.map(({ stops }) => stops.map(({ spotId, slot }) => `${spotId}:${slot}`)), [[], ["dune:afternoon", "spring:afternoon"]]);
});

test("a sight with no time left on its travel day goes to another day in the same city with room (莫高窟 → day 2)", () => {
  const plan = { ...draft(
    [day(1, "酒泉市", [["mogao", "morning"], ["market", "evening"]]), day(2, "酒泉市", [["dune", "afternoon"]]), day(3, "西安市", [["museum", "morning"]], "酒泉市")],
    [flightLeg("outbound", 1, "08:00", "15:45")],
  ), checks: [{ day: 1, spotId: "mogao", status: "open" as const, reservation: { daysAhead: 3 }, movedFrom: null }] };
  const { draft: fitted, fits } = fitDaysToTickets(plan);
  assert.deepEqual(fitted.days.map(({ stops }) => stops.map(({ spotId, slot }) => `${spotId}:${slot}`)), [["market:evening"], ["mogao:morning", "dune:afternoon"], ["museum:morning"]]);
  assert.deepEqual(fits[0].relocated, [{ spotId: "mogao", day: 2 }]);
  assert.deepEqual(fits[0].dropped, []);
  // Its check moves with it, marked as moved from day 1.
  assert.deepEqual(fitted.checks, [{ day: 2, spotId: "mogao", status: "open", reservation: { daysAhead: 3 }, movedFrom: 1 }]);
});

test("a travel day whose title names a sight that left is titled from what it holds; a title that fits stays", () => {
  const names = new Map([["mogao", "莫高窟"], ["market", "沙洲夜市"], ["dune", "鸣沙山"], ["museum", "陕西历史博物馆"]]);
  const first = { ...day(1, "酒泉市", [["mogao", "morning"], ["market", "evening"]]), focus: "敦煌市", theme: "莫高窟与敦煌千年史" };
  const second = { ...day(2, "酒泉市", [["dune", "afternoon"]]), theme: "鸣沙月牙与三危寻迹" };
  const { draft: fitted } = fitDaysToTickets(draft([first, second], [flightLeg("outbound", 1, "08:00", "15:45")]), { names, locale: "zh" });
  assert.deepEqual(fitted.days.map(({ theme }) => theme), ["抵达敦煌 · 沙洲夜市", "鸣沙月牙与三危寻迹"]);
  // Without names nothing is retitled.
  assert.equal(fitDaysToTickets(draft([first, second], [flightLeg("outbound", 1, "08:00", "15:45")])).draft.days[0].theme, "莫高窟与敦煌千年史");
  // A day that lost a sight its title does not name, and still has daytime, keeps its title.
  const kept = { ...day(1, "西安市", [["museum", "morning"], ["dune", "afternoon"]]), theme: "古城漫步" };
  assert.equal(fitDaysToTickets(draft([kept], [flightLeg("outbound", 1, "08:00", "12:55")]), { names }).draft.days[0].theme, "古城漫步");
});
