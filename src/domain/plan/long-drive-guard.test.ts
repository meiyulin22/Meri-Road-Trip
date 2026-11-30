import assert from "node:assert/strict";
import test from "node:test";

import { withoutLongDrive } from "./long-drive-guard";
import type { TransferLeg } from "./transfer-legs";

const flight = {
  flightNo: "MU2216", fromAirport: "敦煌", toAirport: "西安咸阳", departs: "16:35", arrives: "19:00", arriveDayOffset: 0,
  durationMinutes: 145, cabin: "经济舱", price: 656, seatsLeft: 5, charges: null, stopCity: null, codeshare: false,
};
const leg: TransferLeg = {
  kind: "between", day: 4, from: "敦煌市", to: "西安市",
  estimate: { status: "estimated", distanceKm: 1700, durationMinutes: 1074, path: [] },
  flights: { queriedDate: "2026-12-11", checkedAt: "2026-11-30T08:00:00.000Z", options: [flight] },
  recommendation: { mode: "drive", trainCode: null, flightNo: null, reason: "唯一航班不在出发时段内，因此选择自驾。", by: "agent" },
};

test("an 18-hour drive with a flight found becomes that flight, by code, saying why (C2, 敦煌 → 西安)", () => {
  const picked = withoutLongDrive(leg, "zh").recommendation;
  assert.deepEqual([picked?.mode, picked?.flightNo, picked?.by], ["flight", "MU2216", "code"]);
  assert.match(picked?.reason ?? "", /开车要约 17\.9 小时，改坐航班 MU2216（16:35 出发，19:00 到）/u);
});

test("a short drive, a drive with nothing else found, or the traveller's own choice stays", () => {
  const short = { ...leg, estimate: { status: "estimated" as const, distanceKm: 200, durationMinutes: 180, path: [] } };
  assert.equal(withoutLongDrive(short, "zh"), short);
  const nothing = { ...leg, flights: undefined };
  assert.equal(withoutLongDrive(nothing, "zh"), nothing);
  const chosen = { ...leg, recommendation: { ...leg.recommendation!, by: "traveller" as const } };
  assert.equal(withoutLongDrive(chosen, "zh"), chosen);
});

test("a train arriving at 03:19 becomes the quickest that arrives at a sane hour; with none, it stays", async () => {
  const { withoutNightArrival } = await import("./long-drive-guard");
  const train = (code: string, departs: string, arrives: string, durationMinutes: number) => ({ code, from: "南京", to: "苏州", departs, arrives, arriveDayOffset: 0, durationMinutes, seats: [] });
  const night: TransferLeg = {
    kind: "outbound", day: 1, from: "南京", to: "苏州市", estimate: { status: "estimated", distanceKm: 220, durationMinutes: 170, path: [] },
    trains: { queriedDate: "2026-12-09", reference: false, checkedAt: "2026-11-30T08:00:00.000Z", options: [train("V3351", "01:30", "03:19", 109), train("G7001", "08:00", "09:10", 70)] },
    recommendation: { mode: "train", trainCode: "V3351", flightNo: null, reason: "", by: "agent" },
  };
  const picked = withoutNightArrival(night, "zh").recommendation;
  assert.deepEqual([picked?.trainCode, picked?.by], ["G7001", "code"]);
  assert.match(picked?.reason ?? "", /V3351 凌晨 03:19 才到，换成火车 G7001（08:00 出发，09:10 到）/u);
  const only = { ...night, trains: { ...night.trains!, options: [night.trains!.options[0]] } };
  assert.equal(withoutNightArrival(only, "zh"), only);
});
