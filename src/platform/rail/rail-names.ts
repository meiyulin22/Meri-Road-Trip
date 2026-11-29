/**
 * 12306 knows a city by its short name: 丽江, 大理, 上海, not 丽江市 or 大理白族自治州 (probe
 * 2026-11-17: 大理白族自治州 → 未检索到城市). These turn Meri's administrative names, and a
 * picked origin's region, into that short name. Whether 12306 knows it is still checked
 * against its own station table; a name it does not know is "no station", never a guess.
 */

import { shortPlaceName } from "@/domain/location/short-place-name";

/** 大理白族自治州 → 大理, 丽江市 → 丽江, 上海市 → 上海; a name without an ending stays as it is. */
export const railCityName = shortPlaceName;

/** Provinces and the four municipalities, as written at the start of a Tianditu region. */
const provinceStart = /^(?:北京市|天津市|上海市|重庆市|.{2,3}?(?:省|自治区|特别行政区)|内蒙古自治区|广西壮族自治区|西藏自治区|宁夏回族自治区|新疆维吾尔自治区)/u;
const cityPart = /^(.+?(?:自治州|地区|盟|市))/u;

/**
 * The city of a picked origin, from the region Tianditu gave with the suggestion: 上海市闵行区 →
 * 上海, 云南省丽江市古城区 → 丽江. Without a region, the place's own name.
 */
export function railCityOfRegion(region: string | null, name: string): string {
  if (!region) return railCityName(name);
  const province = provinceStart.exec(region)?.[0] ?? "";
  // The municipalities are their own city.
  if (/^(?:北京|天津|上海|重庆)市$/u.test(province)) return province.slice(0, 2);
  const rest = region.slice(province.length);
  const city = cityPart.exec(rest)?.[1];
  return city ? railCityName(city) : railCityName(name);
}
