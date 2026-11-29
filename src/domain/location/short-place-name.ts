/**
 * A place's short name, as people say it: 大理, 丽江, 上海, not 大理白族自治州 or 丽江市. 12306 knows
 * cities by it (rail-names), and the home page's journey cards use it for their titles (C1).
 */

// A 自治州 or 自治县 name carries its peoples between the place and the ending: 大理白族自治州,
// 西双版纳傣族自治州. The peoples are named, longest first, so the place keeps all its characters.
const peoples = ["柯尔克孜", "乌孜别克", "维吾尔", "哈萨克", "鄂温克", "鄂伦春", "达斡尔", "塔吉克", "塔塔尔", "俄罗斯",
  "景颇", "哈尼", "布依", "土家", "蒙古", "朝鲜", "傈僳", "纳西", "拉祜", "裕固", "东乡", "保安", "仫佬", "毛南", "仡佬",
  "独龙", "普米", "阿昌", "德昂", "布朗", "基诺", "门巴", "珞巴", "锡伯", "赫哲", "撒拉",
  "白", "藏", "傣", "彝", "壮", "苗", "侗", "羌", "回", "佤", "瑶", "黎", "畲", "土", "满", "水", "京", "怒"];
const autonomous = new RegExp(`^(.+?)(?:(?:${peoples.join("|")})族)+自治(?:州|县|旗)$`, "u");
const plainSuffix = /^(.+?)(?:特别行政区|地区|市|州|盟|县|区|旗)$/u;

/** 大理白族自治州 → 大理, 丽江市 → 丽江, 上海市 → 上海; a name without an ending stays as it is. */
export function shortPlaceName(adminName: string): string {
  const name = adminName.normalize("NFKC").trim();
  const people = autonomous.exec(name);
  if (people) return people[1];
  const plain = plainSuffix.exec(name);
  // A two-character name such as 沙市 keeps its ending: one character is no city.
  return plain && plain[1].length >= 2 ? plain[1] : name;
}
