import assert from "node:assert/strict";
import test from "node:test";

import { applyDestinationEdit } from "./apply-destination-edit";
import { verifyDestinationChoice } from "./verified-destination-choice";
import { namesSamePlace, picksFromSearch, resolveDestinationPlace, placeNameStem } from "./resolve-destination-place";
import { resolveDestinationCandidates } from "@/domain/location/destination-resolution-policy";
import { destinationPreferenceId } from "@/domain/trip-message/destination-choice-identity";

const meriCandidate = { providerId: "amap-meri", name: "梅里雪山", province: "云南省",
  city: "迪庆藏族自治州", district: "德钦县", region: "云南省迪庆藏族自治州德钦县",
  address: "德钦县", longitude: 98.67, latitude: 28.43, coordinateSystem: "GCJ-02" as const };

test("foreign or missing province metadata cannot enter manual search or resolved destination picks", async () => {
  for (const province of ["北海道", "安大略省", null]) {
    const candidate = { ...meriCandidate, province };
    assert.deepEqual(picksFromSearch([candidate]), []);
    assert.deepEqual(await resolveDestinationPlace(candidate.name, async () => ({ status: "resolved", candidate })),
      { status: "unresolved" });
  }
  assert.deepEqual(picksFromSearch([{ ...meriCandidate, name: "安大略省", province: "安大略省", city: null }]), []);
  assert.deepEqual(await resolveDestinationPlace("安大略省", async () => ({ status: "area", province: "安大略省" })),
    { status: "unresolved" });
  assert.equal((await resolveDestinationPlace("云南", async () => ({ status: "area", province: "云南省" }))).status, "resolved");
});

test("historical foreign offers cannot bypass coverage through the province shortcut", async () => {
  for (const choice of [
    { id: "province:安大略省", name: "安大略省", province: "安大略省" },
    { id: "foreign-city", name: "札幌市", province: "北海道" },
  ]) {
    assert.deepEqual(await verifyDestinationChoice(choice, {
      search: async () => { throw new Error("out-of-scope offers must be rejected before lookup"); },
    }), { status: "unresolved" });
  }
});

test("a foreign city mislabeled as Chinese is still rejected when provider geography disagrees", async () => {
  assert.deepEqual(await verifyDestinationChoice({ id: "foreign", name: "札幌市", province: "云南省" }, {
    search: async () => ({ status: "success", candidates: [{ ...meriCandidate,
      providerId: "foreign", name: "札幌市", province: "北海道", city: "札幌市" }] }),
  }), { status: "unresolved" });
});

test("a spot the provider had to interpret becomes an offer and does not mutate destination until selection", async () => {
  const current = { state: "missing" } as const;
  const result = await applyDestinationEdit(current, { operation: "set", places: ["梅里"], broadRegion: null },
    async () => ({ status: "resolved", pick: { id: "amap-meri", province: "云南省",
      place: "迪庆藏族自治州", spot: "梅里雪山" }, exact: false }), "我想去梅里");
  assert.equal(result.destination, current);
  assert.equal(result.changed, false);
  assert.equal(result.choices?.presentation.choices[0].name, "迪庆藏族自治州");
  assert.equal(result.choices?.presentation.choices[0].spot, "梅里雪山");
  assert.equal(result.choices?.presentation.choices[0].city, "迪庆藏族自治州");
  assert.equal(result.choices?.presentation.mode, "add");
});

test("selection rechecks provider identity and preserves the named spot", async () => {
  const verified = await verifyDestinationChoice({ id: "amap-meri", name: "梅里雪山", province: "云南省",
    city: "迪庆藏族自治州", spot: "梅里雪山" }, {
    search: async () => ({ status: "success", candidates: [meriCandidate] }),
  });
  assert.deepEqual(verified, { status: "verified",
    pick: { province: "云南省", place: "迪庆藏族自治州", spot: "梅里雪山" } });
  const stale = await verifyDestinationChoice({ id: "other", name: "梅里雪山", province: "四川省",
    city: "迪庆藏族自治州", spot: "梅里雪山" }, {
    search: async () => ({ status: "success", candidates: [meriCandidate] }),
  });
  assert.equal(stale.status, "unresolved");
});

test("three POIs for one named spot in one city are one wish, added directly, and reverify independently of POI order", async () => {
  const candidates = [
    { ...meriCandidate, providerId: "park", name: "梅里雪山国家公园景区", address: "东北七公里处" },
    { ...meriCandidate, providerId: "mountain-a" },
    { ...meriCandidate, providerId: "mountain-b", longitude: 98.68 },
  ];
  const result = await applyDestinationEdit({ state: "missing" },
    { operation: "set", places: ["梅里雪山"], broadRegion: null },
    (expression) => resolveDestinationPlace(expression, async (query) => resolveDestinationCandidates(query, candidates)),
    "我想去梅里雪山");
  assert.equal(result.choices, null);
  assert.deepEqual(result.added, [{ province: "云南省", place: "迪庆藏族自治州", spot: "梅里雪山" }]);
  assert.deepEqual(result.destination, { state: "known", source: "user", areas: [
    { province: "云南省", places: [{ name: "迪庆藏族自治州", spots: ["梅里雪山"] }] }] });
  const choice = { id: destinationPreferenceId("云南省", "迪庆藏族自治州", "梅里雪山"), name: "迪庆藏族自治州", province: "云南省", city: "迪庆藏族自治州", spot: "梅里雪山" };
  // IDs and exact coordinates are not the travel decision being confirmed.
  const verified = await verifyDestinationChoice(choice, {
    search: async () => ({ status: "success", candidates: [{ ...candidates[2], providerId: "new-map-record" }] }),
  });
  assert.deepEqual(verified, { status: "verified", pick: {
    province: "云南省", place: "迪庆藏族自治州", spot: "梅里雪山" } });
  assert.equal((await verifyDestinationChoice(choice, {
    search: async () => ({ status: "success", candidates: candidates.map((candidate) => ({ ...candidate, city: "丽江市" })) }),
  })).status, "unresolved");
});

test("three Dalian city records are one exact city, added without a card, and legacy recommendations still verify", async () => {
  const candidates = ["city-a", "city-b", "city-c"].map((providerId) => ({ ...meriCandidate,
    providerId, name: "大连市", province: "辽宁省", city: "大连市", district: null }));
  const result = await applyDestinationEdit({ state: "missing" },
    { operation: "add", places: ["大连市"], broadRegion: null },
    (expression) => resolveDestinationPlace(expression, async (query) => resolveDestinationCandidates(query, candidates)),
    "还想去大连市");
  assert.equal(result.choices, null);
  assert.deepEqual(result.added, [{ province: "辽宁省", place: "大连市", spot: null }]);
  for (const choice of [{ id: destinationPreferenceId("辽宁省", "大连市", null), name: "大连市", province: "辽宁省", city: "大连市" },
    { id: "legacy-random", name: "大连市", province: "辽宁省" }]) {
    assert.deepEqual(await verifyDestinationChoice(choice, {
      search: async () => ({ status: "success", candidates }),
    }), { status: "verified", pick: { province: "辽宁省", place: "大连市", spot: null } });
  }
});

test("same-name spots in different cities stay separate, and different preferences within one city stay separate", async () => {
  const result = await applyDestinationEdit({ state: "missing" },
    { operation: "add", places: ["同名山", "另一个景点"], broadRegion: null }, async (expression) =>
      expression === "同名山" ? { status: "ambiguous", options: [
        { id: "a", province: "云南省", place: "迪庆藏族自治州", spot: expression },
        { id: "b", province: "云南省", place: "丽江市", spot: expression },
        { id: "c", province: "四川省", place: "甘孜藏族自治州", spot: expression },
      ] } : { status: "resolved", pick: { id: "d", province: "云南省", place: "迪庆藏族自治州", spot: expression }, exact: false }, "同名山和另一个景点");
  assert.equal(result.choices?.presentation.choices.length, 4);
  assert.equal(new Set(result.choices?.presentation.choices.map((choice) => choice.id)).size, 4);
});

test("only the user's own words plus an administrative or scenic suffix count as the same place", () => {
  for (const [name, said] of [["大连市", "大连"], ["大连市", "大连市"], ["云南省", "云南"], ["迪庆藏族自治州", "迪庆"],
    ["阿坝藏族羌族自治州", "阿坝"], ["香格里拉市", "香格里拉"], ["玉龙雪山风景区", "玉龙雪山"], ["香港特别行政区", "香港"]]) {
    assert.equal(namesSamePlace(name, said), true, `${said} → ${name}`);
  }
  for (const [name, said] of [["大连市", "大莲"], ["梅里雪山", "梅里"], ["大理白族自治州", "大"],
    ["梅里雪山观景台", "梅里雪山"], ["丽江古城", "丽江"]]) {
    assert.equal(namesSamePlace(name, said), false, `${said} → ${name}`);
  }
});

test("a sight filed under its own 市 is added under the user's word for it; any other prefix is offered", async () => {
  const westLake = { ...meriCandidate, providerId: "amap-west-lake", name: "杭州西湖风景名胜区", province: "浙江省",
    city: "杭州市", district: "西湖区" };
  assert.deepEqual(await resolveDestinationPlace("西湖", async () => ({ status: "resolved", candidate: westLake })),
    { status: "resolved", exact: true, pick: { id: "amap-west-lake", province: "浙江省", place: "杭州市", spot: "西湖",
      detail: "杭州西湖风景名胜区 · 西湖区 · 德钦县" } });
  assert.equal(namesSamePlace("杭州西湖风景名胜区", "西湖", westLake), true);
  assert.equal(namesSamePlace("杭州西湖风景名胜区", "西湖"), false);
  // A name that is the 市 itself stays exact with the 市 known: 大连市 is not 「大连」 + 「市」 cut off.
  assert.equal(namesSamePlace("大连市", "大连", { city: "大连市", district: "中山区", province: "辽宁省" }), true);

  const monastery = { ...meriCandidate, providerId: "amap-songzanlin", name: "噶丹松赞林寺", district: "香格里拉市" };
  const offered = await resolveDestinationPlace("松赞林寺", async () => ({ status: "resolved", candidate: monastery }));
  assert.equal(offered.status === "resolved" && offered.exact, false);
  assert.equal(offered.status === "resolved" ? offered.pick.spot : null, "噶丹松赞林寺");
});

test("exact names are written straight in while uncertain ones in the same message are offered", async () => {
  const result = await applyDestinationEdit({ state: "known", source: "user", areas: [{ province: "云南省", places: [] }] },
    { operation: "add", places: ["大连", "大里"], broadRegion: null }, async (expression) => expression === "大连"
      ? { status: "resolved", pick: { id: "dl", province: "辽宁省", place: "大连市", spot: null }, exact: true }
      : { status: "resolved", pick: { id: "dali", province: "云南省", place: "大理白族自治州", spot: null }, exact: false },
    "我想去大连和大里");
  assert.equal(result.changed, true);
  assert.deepEqual(result.destination, { state: "known", source: "user", areas: [
    { province: "云南省", places: [] }, { province: "辽宁省", places: [{ name: "大连市", spots: [] }] }] });
  assert.equal(result.choices?.answering, "大里");
  assert.deepEqual(result.choices?.presentation.choices.map((choice) => choice.name), ["大理白族自治州"]);
});

test("an exact name already in the Journey changes nothing", async () => {
  const current = { state: "known" as const, source: "user" as const,
    areas: [{ province: "辽宁省", places: [{ name: "大连市", spots: [] }] }] };
  const result = await applyDestinationEdit(current, { operation: "add", places: ["大连"], broadRegion: null },
    async () => ({ status: "resolved", pick: { id: "dl", province: "辽宁省", place: "大连市", spot: null }, exact: true }),
    "大连");
  assert.equal(result.changed, false);
  assert.equal(result.destination, current);
  assert.deepEqual(result.added, []);
});

test("a name the model wrote but the user never typed is offered, however exactly it matched", async () => {
  const result = await applyDestinationEdit({ state: "missing" }, { operation: "add", places: ["大理"], broadRegion: null },
    async () => ({ status: "resolved", pick: { id: "dali", province: "云南省", place: "大理白族自治州", spot: null }, exact: true }),
    "我还想去大莲");
  assert.equal(result.changed, false);
  assert.deepEqual(result.added, []);
  assert.deepEqual(result.choices?.presentation.choices.map((choice) => choice.name), ["大理白族自治州"]);
});

/**
 * A synthetic record, not a captured provider answer: the reported card showed 河北省 ·
 * 石家庄市 · 江浙沪, and a record named 江浙沪 filed there is what produces it.
 */
const jiangzhehuInShijiazhuang = { providerId: "synthetic-commercial-poi", name: "江浙沪", province: "河北省",
  city: "石家庄市", district: "长安区", region: "河北省 石家庄市 长安区", address: "synthetic",
  longitude: 114.5, latitude: 38.04, coordinateSystem: "GCJ-02" as const, kind: "other" as const };
const jiangzhehuMessage = "我想去江浙沪玩一玩 有推荐吗 玩7天 从大连出发";
const resolveToShijiazhuang = (expression: string) => resolveDestinationPlace(expression,
  async (query) => resolveDestinationCandidates(query, [jiangzhehuInShijiazhuang]));
const jiangzhehuProvinces = [
  { province: "江苏省", place: null, spot: null },
  { province: "浙江省", place: null, spot: null },
  { province: "上海市", place: null, spot: null },
];

test("a map record named 江浙沪 is a shop, which no longer matches by name, and the name never reaches the map", async () => {
  // This is how the bug happened: by name alone the record was the place the user said.
  // The policy now refuses a shop ("other", no place suffix, not a division) whatever its name.
  const lookedUp = await resolveToShijiazhuang("江浙沪");
  assert.equal(lookedUp.status, "unresolved");

  const result = await applyDestinationEdit({ state: "missing" },
    { operation: "set", places: ["江浙沪"], broadRegion: null },
    async () => { throw new Error("a region nickname must not be looked up"); }, jiangzhehuMessage);
  assert.deepEqual(result.added, jiangzhehuProvinces);
  assert.equal(result.changed, true);
  assert.equal(result.choices, null);
  assert.deepEqual(result.destination.state === "known" && result.destination.areas.map((area) => area.province),
    ["江苏省", "浙江省", "上海市"]);
});

test("江浙沪 the model brings up on a turn the user only said 「都可」 is offered as its provinces, never 石家庄", async () => {
  const result = await applyDestinationEdit({ state: "missing" },
    { operation: "add", places: ["江浙沪"], broadRegion: null }, resolveToShijiazhuang, "都可");
  assert.equal(result.changed, false);
  assert.equal(result.choices?.answering, "江浙沪");
  assert.deepEqual(result.choices?.presentation.choices.map((choice) => [choice.id, choice.province, choice.city]),
    [["province:江苏省", "江苏省", undefined], ["province:浙江省", "浙江省", undefined],
      ["province:上海市", "上海市", undefined]]);
});

test("江浙沪 as the model's broad region replaces the cities it guessed with the provinces it means", async () => {
  const looked: string[] = [];
  const result = await applyDestinationEdit({ state: "missing" },
    { operation: "set", places: ["苏州市", "杭州市", "石家庄市"], broadRegion: "江浙沪" },
    async (expression) => { looked.push(expression); return resolveToShijiazhuang(expression); }, jiangzhehuMessage);
  assert.deepEqual(looked, []);
  assert.deepEqual(result.added, jiangzhehuProvinces);
  assert.equal(result.choices, null);
});

test("a nickname beside an ordinary place expands while the other place is still looked up", async () => {
  const looked: string[] = [];
  const result = await applyDestinationEdit({ state: "missing" },
    { operation: "set", places: ["川渝", "大理"], broadRegion: null },
    async (expression) => {
      looked.push(expression);
      return { status: "resolved", pick: { id: "dali", province: "云南省", place: "大理白族自治州", spot: null }, exact: true };
    }, "想去川渝和大理");
  assert.deepEqual(looked, ["大理"]);
  assert.deepEqual(result.added.map((pick) => pick.province), ["四川省", "重庆市", "云南省"]);
});

test("a nickname province picked from a card is saved without another lookup, 上海市 included", async () => {
  assert.deepEqual(await verifyDestinationChoice({ id: "province:上海市", name: "上海市", province: "上海市" }, {
    search: async () => { throw new Error("a province card needs no lookup"); },
  }), { status: "verified", pick: { province: "上海市", place: null, spot: null } });
});

test("when the conversation model already lists whole provinces under a broad region, they are used as given", async () => {
  const result = await applyDestinationEdit({ state: "missing" },
    { operation: "set", places: ["江苏省", "浙江省", "上海市"], broadRegion: "江浙沪" },
    async () => { throw new Error("provinces need no lookup"); }, jiangzhehuMessage,
    async () => { throw new Error("the model already decided; nothing is read again"); });
  assert.deepEqual(result.added, jiangzhehuProvinces);
});

test("the model's reading decides a group the nickname table does not know, and overrides the table", async () => {
  const bashu = await applyDestinationEdit({ state: "missing" },
    { operation: "set", places: ["巴蜀"], broadRegion: null },
    async () => { throw new Error("a province group is not looked up"); }, "我想去巴蜀玩",
    async (expression) => expression === "巴蜀" ? ["四川省", "重庆市"] : null);
  assert.deepEqual(bashu.added.map((pick) => pick.province), ["四川省", "重庆市"]);
  // The model read 江浙 as something else: its answer stands, and the name goes to the map.
  const looked: string[] = [];
  await applyDestinationEdit({ state: "missing" }, { operation: "set", places: ["江浙"], broadRegion: null },
    async (expression) => { looked.push(expression); return { status: "unresolved" }; }, "我想去江浙", async () => null);
  assert.deepEqual(looked, ["江浙"]);
});

const lijiangOldTown = { providerId: "tianditu-lijiang-old-town", name: "丽江古城", province: "云南省",
  city: "丽江市", district: "古城区", region: "云南省丽江市古城区", address: "古城区",
  longitude: 100.23, latitude: 26.87, coordinateSystem: "CGCS2000" as const, kind: "sight" as const };
const lijiangCity = { ...lijiangOldTown, providerId: "tianditu-lijiang-city", name: "丽江市", district: null,
  region: "云南省丽江市", address: null, kind: undefined };

test("a city's own short name is the city, never a spot of it, even when a sight comes back first", async () => {
  // Tianditu sometimes answers 丽江 with 丽江古城 first. The user named the city.
  const resolution = await resolveDestinationPlace("丽江", async (expression) =>
    resolveDestinationCandidates(expression, [lijiangOldTown]));
  const picks = resolution.status === "resolved" ? [resolution.pick]
    : resolution.status === "ambiguous" ? resolution.options : [];
  assert.ok(picks.length > 0);
  assert.ok(picks.every((pick) => pick.place === "丽江市" && pick.spot === null));
  // Searching by hand still lists the old town as a spot the user can pick on purpose.
  assert.deepEqual(picksFromSearch([lijiangOldTown]).map(({ place, spot }) => [place, spot]), [["丽江市", "丽江古城"]]);
});

test("a card saved with the city's short name as its spot still adds the city", async () => {
  const choice = { id: destinationPreferenceId("云南省", "丽江市", "丽江"), name: "丽江市", province: "云南省",
    city: "丽江市", spot: "丽江" };
  // On the second lookup Tianditu answers with the city itself, which used to fail as a mismatch.
  assert.deepEqual(await verifyDestinationChoice(choice, {
    search: async () => ({ status: "success", candidates: [lijiangCity] }),
  }), { status: "verified", pick: { province: "云南省", place: "丽江市", spot: null } });
  assert.deepEqual(await verifyDestinationChoice(choice, {
    search: async () => ({ status: "provider_error" }),
  }), { status: "provider_error" });
});

test("a scenic area that shares its city's name stays a distinct choice under its full name", async () => {
  const scenic = { ...lijiangOldTown, providerId: "huangshan-scenic", name: "黄山风景区", province: "安徽省",
    city: "黄山市", district: "黄山区", region: "安徽省黄山市黄山区" };
  assert.deepEqual(picksFromSearch([scenic]).map(({ place, spot }) => [place, spot]), [["黄山市", "黄山风景区"]]);
  // Named as 黄山, the scenic area keeps its full name, so it is not mistaken for 黄山市.
  const resolution = await resolveDestinationPlace("黄山", async (expression) =>
    resolveDestinationCandidates(expression, [scenic]));
  assert.equal(resolution.status === "resolved" ? resolution.pick.spot : null, "黄山风景区");
});

test("placeNameStem is the shortest stem before the administrative suffix, for matching text", () => {
  assert.equal(placeNameStem("迪庆藏族自治州"), "迪庆");
  assert.equal(placeNameStem("大理白族自治州"), "大理");
  // Only real peoples count before 族: 版纳傣族 is not one, so the stem is the whole 西双版纳 (2026-11-27).
  assert.equal(placeNameStem("西双版纳傣族自治州"), "西双版纳");
  assert.equal(placeNameStem("阿坝藏族羌族自治州"), "阿坝");
  assert.equal(placeNameStem("湘西土家族苗族自治州"), "湘西");
  assert.equal(placeNameStem("丽江市"), "丽江");
  assert.equal(placeNameStem("北京市"), "北京");
  assert.equal(placeNameStem("香格里拉"), "香格里拉");
});

test("a card's spot in the traveller's words verifies against the map's name for the same place (C2, 敦煌 → 敦煌市)", async () => {
  const dunhuang = { ...meriCandidate, providerId: "tdt-dunhuang", name: "敦煌市", province: "甘肃省", city: "酒泉市",
    district: "敦煌市", region: "甘肃省酒泉市敦煌市", address: "敦煌市" };
  const choice = { id: destinationPreferenceId("甘肃省", "酒泉市", "敦煌"), name: "酒泉市", province: "甘肃省", city: "酒泉市", spot: "敦煌" };
  const verified = await verifyDestinationChoice(choice, { search: async () => ({ status: "success", candidates: [dunhuang] }) });
  assert.equal(verified.status, "verified");
  if (verified.status !== "verified") return;
  assert.equal(verified.pick.place, "酒泉市");
  assert.equal(verified.pick.spot, "敦煌市");
  // Another place in the same city is still not this card.
  const other = await verifyDestinationChoice({ ...choice, id: destinationPreferenceId("甘肃省", "酒泉市", "嘉峪关"), spot: "嘉峪关" },
    { search: async () => ({ status: "success", candidates: [dunhuang] }) });
  assert.equal(other.status, "unresolved");
});
