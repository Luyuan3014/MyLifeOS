/* Pure data model for MyLifeOS archive dashboards (全部 / 经历 / 人物 / 判断).
 * Status strings and rules mirror core/evidence.blood, core/archive.blood and ui/achievements.tsx.
 * No runtime imports: safe to bundle for Node tests and offline rendering. */
import type { AchievementView, Snapshot, SnapshotRecord } from "./bridge";

export const KIND_COLORS: Record<string, string> = {
  经历: "var(--series-6)",
  人物: "var(--series-5)",
  项目: "var(--series-2)",
  求职: "var(--series-4)",
  判断: "var(--series-1)",
  目标: "var(--series-3)",
  决策: "var(--series-8)",
};
export const kindColor = (kind: string) => KIND_COLORS[kind] ?? "var(--series-7)";
export const GOOD = "var(--series-6)";
export const WARN = "var(--series-4)";
export const BAD = "var(--series-1)";
export const QUIET = "var(--pewter)";
export const INFER = "var(--series-2)";
export const DEFAULT_STATES = ["待确认", "已确认", "已撤回"];
const ACH_HEADER = "【MyLifeOS 成果整理 v1】"; // same literal as ui/achievements.tsx ACHIEVEMENT_HEADER
export const EXACT_KEY_RE = /^[0-9a-f]{16}\.[1-9][0-9]*$/;
const DAY = 86_400_000;

export const clip = (s: string, max: number) => {
  const chars = Array.from(s);
  return chars.length <= max ? s : chars.slice(0, Math.max(1, max - 1)).join("") + "…";
};

export function headingOf(body: string): string {
  for (const line of body.split(/\r?\n/)) if (line.trim()) return line.trim();
  return "（正文为空）";
}

export function judgmentStateColor(state: string): string {
  if (state === "已确认") return GOOD;
  if (state === "待确认") return WARN;
  if (state === "已撤回") return QUIET;
  return "var(--series-5)";
}

/** Exact colour mapping used by ui/achievements.tsx accentForStatus, so an evidence status has one colour everywhere. */
export function evidenceStatusColor(status: string): string {
  if (status === "已核对" || status === "原文当前版" || status === "已确认判断") return GOOD;
  if (status === "待复核" || status === "数字待核" || status === "含已撤回依据") return WARN;
  if (status === "已撤回" || status === "依据缺失" || status === "引用格式无效") return BAD;
  return INFER;
}

// ────────── Fuzzy `when` parsing (never fabricates a year for life stages or spans) ──────────

export type TimePrecision = "day" | "month" | "year" | "relative" | "span" | "text" | "blank";
export type WhenCategory = "exactDM" | "yearApprox" | "range" | "stage" | "blank";

export interface ParsedWhen {
  raw: string;
  precision: TimePrecision;
  /** Non-null only when the item belongs to one calendar year (day/month/year/relative). */
  axisYear: number | null;
  month: number | null;
  day: number | null;
  approx: boolean;
  startYear: number | null;
  endYear: number | null;
  label: string;
  note: string;
}

const CN_DIGITS: Record<string, number> = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
function cnNumber(s: string): number | null {
  if (!s) return null;
  if (/^\d+$/.test(s)) return Number(s);
  if (s === "十") return 10;
  const ten = s.indexOf("十");
  if (ten >= 0 && s.length <= 3) {
    const tens = ten === 0 ? 1 : CN_DIGITS[s[0]];
    const ones = ten === s.length - 1 ? 0 : CN_DIGITS[s[s.length - 1]];
    if (tens !== undefined && ones !== undefined) return tens * 10 + ones;
    return null;
  }
  return s.length === 1 && CN_DIGITS[s] !== undefined ? CN_DIGITS[s] : null;
}

const validYear = (y: number) => Number.isInteger(y) && y >= 1000 && y <= 2200;
const validMonth = (m: number) => Number.isInteger(m) && m >= 1 && m <= 12;
function validDay(y: number, m: number, d: number) {
  return validMonth(m) && Number.isInteger(d) && d >= 1 && d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
}
const pad2 = (n: number) => String(n).padStart(2, "0");
const isoDayUtc = (d: Date) => `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;

export function parseFuzzyWhen(when: string, created: string): ParsedWhen {
  const raw = when ?? "";
  const t = raw.trim();
  const base = { raw, month: null, day: null, startYear: null, endYear: null } as const;
  if (!t) {
    return { ...base, precision: "blank", axisYear: null, approx: true, label: "未填发生时间", note: "发生时间留空，不归入任何年份。" };
  }
  const hasApproxWord = /[约大概前后左右近]|上下/.test(t);

  const cm = created.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  const ref = cm && validDay(Number(cm[1]), Number(cm[2]), Number(cm[3]))
    ? new Date(Date.UTC(Number(cm[1]), Number(cm[2]) - 1, Number(cm[3])))
    : null;
  const refStamp = ref ? isoDayUtc(ref) : "";
  const yearTokens = [...t.matchAll(/(?:^|[^\d])(\d{4})(?!\d)/g)].map((m) => Number(m[1])).filter(validYear);
  const offsets: Record<string, number> = { 大前年: -3, 前年: -2, 去年: -1, 上年: -1, 今年: 0, 本年: 0, 明年: 1, 后年: 2 };
  let relativeYear: RegExpMatchArray | undefined;
  if (ref) {
    // 年份只按年平移，不能用保存日补齐月日（尤其是闰日）。
    for (const m of t.matchAll(/(大前年|前年|去年|上年|今年|本年|明年|后年|(?<!\d)(\d{1,2}|[一二两三四五六七八九十]{1,3})\s*年前)(?:\s*(\d{1,2})\s*月)?/g)) {
      const yearsAgo = m[2] ? cnNumber(m[2]) : null;
      if (m[2] && !yearsAgo) continue;
      const delta = yearsAgo ? -yearsAgo : offsets[m[1]];
      yearTokens.push(ref.getUTCFullYear() + delta);
      relativeYear = m;
    }
  }
  if (yearTokens.length >= 2) {
    const startYear = Math.min(...yearTokens), endYear = Math.max(...yearTokens);
    return { ...base, precision: "span", axisYear: null, startYear, endYear, approx: true,
      label: `${startYear}–${endYear}`, note: "原文提及多个年份，作为年份区间展示，不拆入单一年份。" };
  }
  if (relativeYear) {
    const year = yearTokens[0];
    const month = validMonth(Number(relativeYear[3])) ? Number(relativeYear[3]) : null;
    return { ...base, precision: "relative", axisYear: year, month, approx: true,
      label: month ? `≈ ${year}-${pad2(month)}` : `≈ ${year} 年`,
      note: `原话「${relativeYear[0]}」按本版保存日期 ${refStamp} 推算年份（约）` };
  }
  const relDay: Array<[RegExp, number]> = [[/前天/, -2], [/昨天|昨日/, -1], [/今天|今日/, 0], [/明天/, 1]];
  for (const [re, delta] of relDay) {
    const m = t.match(re);
    if (m && ref && !yearTokens.length) {
      const d = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), ref.getUTCDate() + delta));
      return { ...base, precision: "relative", axisYear: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(),
        approx: true, label: `≈ ${isoDayUtc(d)}`, note: `原话「${m[0]}」按本版保存日期 ${refStamp} 推算（约）` };
    }
  }
  const relMon = t.match(/(上个月|上月|这个月|本月|下个月)/);
  if (relMon && ref && !yearTokens.length) {
    const delta = relMon[1] === "上个月" || relMon[1] === "上月" ? -1 : relMon[1] === "下个月" ? 1 : 0;
    const d = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth() + delta, 1));
    return { ...base, precision: "relative", axisYear: d.getUTCFullYear(), month: d.getUTCMonth() + 1, approx: true,
      label: `≈ ${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}`, note: `原话「${relMon[0]}」按本版保存日期 ${refStamp} 推算（约）` };
  }

  const dayM = t.match(/(?:^|[^\d])(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?(?![\d])/);
  if (dayM) {
    const y = Number(dayM[1]), m = Number(dayM[2]), d = Number(dayM[3]);
    if (!validDay(y, m, d)) {
      return { ...base, precision: "text", axisYear: null, approx: true, label: clip(t, 24), note: "日期中的月份或日数值无效，保留原话不猜测。" };
    }
    const clean = /^[0-9\s\-/.年月日]+$/.test(t);
    const approx = hasApproxWord || !clean;
    return { ...base, precision: "day", axisYear: y, month: m, day: d, approx,
      label: `${y}-${pad2(m)}-${pad2(d)}${approx ? "（约）" : ""}`,
      note: approx ? (hasApproxWord ? "含「约/前后」等模糊词，按所标日期附近理解" : "从含其他文字的描述中提取日期，请对照原文核对") : "" };
  }

  const monM = t.match(/(?:^|[^\d])(\d{4})\s*[-/.年]\s*(\d{1,2})\s*月?(?![\d/-])/);
  if (monM) {
    const y = Number(monM[1]), m = Number(monM[2]);
    if (!validYear(y) || !validMonth(m)) {
      return { ...base, precision: "text", axisYear: null, approx: true, label: clip(t, 24), note: "月份数值不在 1–12 范围内，保留原话不猜测。" };
    }
    const approx = hasApproxWord || !/^\d{4}\s*[-/.年]\s*\d{1,2}\s*月?$/.test(t);
    return { ...base, precision: "month", axisYear: y, month: m, approx,
      label: `${y}-${pad2(m)}${approx ? "（约）" : ""}`,
      note: approx ? "按月或模糊月份描述定位" : "精确到月份的描述" };
  }

  if (/(?:^|[^\d])\d{4}\s*[-/]\d{1,2}(?![\d])/.test(t)) {
    return { ...base, precision: "text", axisYear: null, approx: true, label: clip(t, 24), note: "日期分隔符后的数值不完整，未折算年份。" };
  }
  const yrM = t.match(/(?:^|[^\d])(\d{4})(?![\d/-])/);
  if (yrM && validYear(Number(yrM[1]))) {
    const y = Number(yrM[1]);
    const exactYearOnly = /^\s*\d{4}\s*年?\s*$/.test(t);
    const approx = !exactYearOnly || hasApproxWord;
    return { ...base, precision: "year", axisYear: y, approx: true,
      label: approx ? `≈ ${y} 年` : `${y} 年`,
      note: approx ? "仅年份或含模糊修饰，定位到该年但不代表具体月日" : "发生时间精确到年份" };
  }

  return { ...base, precision: "text", axisYear: null, approx: true, label: clip(t, 24), note: "时期或原话描述，不猜测对应的公历年份。" };
}

export function whenCategory(p: ParsedWhen): WhenCategory {
  if (p.precision === "blank") return "blank";
  if (p.precision === "span") return "range";
  if (p.precision === "text") return "stage";
  if ((p.precision === "day" || p.precision === "month") && !p.approx) return "exactDM";
  return "yearApprox";
}

export const WHEN_CATEGORY_META: Array<{ key: "all" | WhenCategory; label: string; color: string }> = [
  { key: "all", label: "全部时间", color: "var(--halo)" },
  { key: "exactDM", label: "精确到日/月", color: GOOD },
  { key: "yearApprox", label: "年份/相对推算", color: "var(--series-2)" },
  { key: "range", label: "跨年份区间", color: "var(--series-5)" },
  { key: "stage", label: "时期原话", color: "var(--series-8)" },
  { key: "blank", label: "未填时间", color: QUIET },
];

// ────────── Relation & version index ──────────

export interface VersionRef {
  key: string;
  target?: SnapshotRecord;
  latest?: SnapshotRecord;
  latestKey: string;
  exists: boolean;
  stale: boolean;
  isLatest: boolean;
  self: boolean;
  withdrawnJudgment: boolean;
}

export interface EvidenceLink extends VersionRef {
  status: string;
  code: string;
  color: string;
  note: string;
  origin: string;
  role: "experience" | "judgment" | "other" | "missing";
}

export interface RelationIndex {
  all: Record<string, SnapshotRecord>;
  kinds: string[];
  states: string[];
  latestByUid: Map<string, SnapshotRecord>;
  versionsByUid: Map<string, SnapshotRecord[]>;
  latestRecords: SnapshotRecord[];
  exactBacklinks: Map<string, SnapshotRecord[]>;
  uidBacklinks: Map<string, Array<{ src: SnapshotRecord; citedKey: string; staleCite: boolean }>>;
  outLinks: Map<string, VersionRef[]>;
  validByKey: Map<string, boolean>;
  generalLink: (ownerKey: string, key: string) => VersionRef;
  evidenceLink: (owner: SnapshotRecord, key: string) => EvidenceLink;
}

/** Mirror of Record.validate in core/archive.blood (non-recursive per-record check over the full version map). */
export function isRecordValid(r: SnapshotRecord, all: Record<string, SnapshotRecord>, kinds: string[], states: string[]): boolean {
  if (!kinds.includes(r.kind) || !r.body || !r.body.trim() || r.when.includes("\n") || r.when.includes("\r")) return false;
  let hasExperience = false;
  for (const key of r.links || []) {
    const target = all[key];
    if (!target || target.uid === r.uid) return false;
    if (target.kind === "经历") hasExperience = true;
  }
  if (r.kind === "判断") return states.includes(r.state) && hasExperience;
  return r.state.length === 0;
}

export function buildRelationIndex(
  rows: SnapshotRecord[],
  all: Record<string, SnapshotRecord>,
  book?: Pick<Snapshot, "kinds" | "states">,
): RelationIndex {
  const kinds = book?.kinds?.length ? book.kinds : Object.keys(KIND_COLORS);
  const states = book?.states?.length ? book.states : DEFAULT_STATES;
  const versionsByUid = new Map<string, SnapshotRecord[]>();
  for (const r of Object.values(all)) {
    const list = versionsByUid.get(r.uid);
    if (list) list.push(r); else versionsByUid.set(r.uid, [r]);
  }
  const latestByUid = new Map<string, SnapshotRecord>();
  for (const [uid, list] of versionsByUid) {
    list.sort((a, b) => a.version - b.version);
    latestByUid.set(uid, list[list.length - 1]);
  }
  const exactBacklinks = new Map<string, SnapshotRecord[]>();
  const uidBacklinks = new Map<string, Array<{ src: SnapshotRecord; citedKey: string; staleCite: boolean }>>();
  const outLinks = new Map<string, VersionRef[]>();
  const validByKey = new Map<string, boolean>();

  const makeRef = (key: string): VersionRef => {
    const target = all[key];
    const latest = target ? latestByUid.get(target.uid) : undefined;
    const latestKey = latest ? latest.key : "";
    const stale = !!target && !!latest && latest.key !== key;
    return {
      key, target, latest, latestKey, exists: !!target, stale, isLatest: !!target && !stale,
      self: false, withdrawnJudgment: !!target && target.kind === "判断" && target.state === "已撤回",
    };
  };
  const refCache = new Map<string, VersionRef>();
  const cachedRef = (key: string) => {
    let r = refCache.get(key);
    if (!r) { r = makeRef(key); refCache.set(key, r); }
    return r;
  };

  for (const r of Object.values(all)) validByKey.set(r.key, isRecordValid(r, all, kinds, states));

  const sortedRows = [...rows].sort((a, b) => (b.created || "").localeCompare(a.created || ""));
  for (const src of sortedRows) {
    const outs: VersionRef[] = [];
    const seenUid = new Set<string>();
    for (const key of src.links || []) {
      const ref = cachedRef(key);
      const target = ref.target;
      const ownerSelf = !!target && target.uid === src.uid;
      outs.push(ownerSelf ? { ...ref, self: true } : ref);
      if (!target || ownerSelf) continue;
      const ex = exactBacklinks.get(key);
      if (ex) ex.push(src); else exactBacklinks.set(key, [src]);
      const entry = { src, citedKey: key, staleCite: ref.stale };
      const byUid = uidBacklinks.get(target.uid);
      if (byUid) {
        if (!seenUid.has(target.uid)) byUid.push(entry);
      } else uidBacklinks.set(target.uid, [entry]);
      seenUid.add(target.uid);
    }
    outLinks.set(src.key, outs);
  }

  const generalCache = new Map<string, VersionRef>();
  const generalLink = (ownerKey: string, key: string) => {
    const ck = ownerKey + "->" + key;
    let v = generalCache.get(ck);
    if (!v) {
      const base = cachedRef(key);
      v = { ...base, self: !!base.target && base.target.uid === ownerKey.split(".")[0] };
      generalCache.set(ck, v);
    }
    return v;
  };

  const evCache = new Map<string, EvidenceLink>();
  const evidenceLink = (owner: SnapshotRecord, key: string): EvidenceLink => {
    const ck = owner.key + "|" + key;
    const hit = evCache.get(ck);
    if (hit) return hit;
    const base = makeRef(key);
    const self = !!base.target && base.target.uid === owner.uid;
    const ref: VersionRef = { ...base, self };
    let status = "", code = "", note = "", origin = "无效引用", role: EvidenceLink["role"] = "missing";
    if (!EXACT_KEY_RE.test(key)) {
      status = "引用格式无效"; code = "bad_key";
      note = `${key} 不是规范的精确版本编号（16 位小写十六进制编号.正整数版本），请重新选择关联版本。`;
    } else if (!ref.exists) {
      status = "依据缺失"; code = "missing";
      note = ref.latestKey
        ? `未找到所引精确版本 ${key}（该编号当前最新为 ${ref.latestKey}），缺失依据不能视为有效。`
        : `未找到所引精确版本 ${key}，缺失依据不能视为有效；请重新选择关联。`;
    } else {
      const t = ref.target!;
      origin = t.kind === "经历" ? "原文证据" : t.kind === "判断" ? "本人判断（推断）" : "其他记录";
      role = t.kind === "经历" ? "experience" : t.kind === "判断" ? "judgment" : "other";
      if (self || !validByKey.get(key)) {
        status = "记录无效"; code = "invalid_record"; role = "missing";
        note = self ? "该关联指向同一编号的记录，属于无效自引用。" : `${key} 未通过档案记录自身校验（类型、状态或依据不合法），不能作为有效依据。`;
      } else if (ref.withdrawnJudgment) {
        status = "已撤回"; code = "withdrawn";
        note = `关联判断 ${key} 已撤回，撤回内容不能作为有效依据；请移除该关联或改用未撤回依据。`;
      } else if (role === "other") {
        status = "非经历依据"; code = "unsupported_kind";
        note = `关联记录类型为「${t.kind}」，不属于经历原文；补充阅读可以，但不能替代判断所需的经历依据。`;
      } else if (ref.stale) {
        status = "待复核"; code = "stale";
        note = `依据 ${key} 是旧版（已有新版 ${ref.latestKey}）：仍保留旧链接、未自动替换，需对照后由本人决定是否修订引用。`;
      } else if (role === "judgment" && t.review) {
        status = "待复核"; code = "judgment_review";
        note = `关联判断 ${key} 自身的依据已有新版，需先修订并复核该判断。`;
      } else if (role === "experience") {
        status = "原文当前版"; code = "";
        note = "当前最新版的经历原文，可逐字核对。";
      } else if (t.state === "已确认") {
        status = "已确认判断"; code = "";
        note = "本人已确认且依据当前有效的判断；注意推断仍不同于经历原文。";
      } else {
        status = "待确认判断"; code = "judgment_unconfirmed";
        note = `关联判断 ${key} 仍为「待确认」，属于本人尚未确认的推断，不能当作已确认结论。`;
      }
    }
    const out: EvidenceLink = { ...ref, status, code, color: evidenceStatusColor(status), note, origin, role };
    evCache.set(ck, out);
    return out;
  };

  return { all, kinds, states, latestByUid, versionsByUid, latestRecords: rows, exactBacklinks, uidBacklinks, outLinks, validByKey, generalLink, evidenceLink };
}

// ────────── Achievements linked to experiences (exact key vs same-uid other version) ──────────

export interface RelatedAchievement {
  achievement: AchievementView;
  citedKeys: string[];         // exact keys of this experience's uid cited by the achievement
  exact: boolean;              // cites exp.key itself
  otherVersions: string[];     // cited keys of exp.uid other than exp.key (old versions when exp is latest)
  linkedByExperience: boolean; // exp.links points to this achievement's uid too
}

export function isAchievementLike(r: SnapshotRecord) {
  return r.kind === "项目" && (r.body === ACH_HEADER || r.body.startsWith(ACH_HEADER + "\n") || r.body.startsWith(ACH_HEADER + "\r\n"));
}

export function listAchievements(book: Snapshot): AchievementView[] {
  if (Array.isArray(book.achievements)) return book.achievements;
  const latestSet = new Set(book.latest || []);
  return book.records.filter((r) => latestSet.has(r.key) && isAchievementLike(r)).map((r) => ({
    key: r.key, uid: r.uid, version: r.version, created: r.created, when: r.when,
    action: "", result: "", quant: "", capability: "", draft: headingOf(r.body), draft_source: "",
    links: [...r.links], evidence: [], review: r.review, stale: false, withdrawn: false, ready: false,
    status: r.review ? "待复核" : "待核对", quant_origin: "", capability_status: "",
    unverified_numbers: [], questions: [], question_count: 0, blocking_count: 0,
  }));
}

export function buildAchievementLinkMap(achievements: AchievementView[], all: Record<string, SnapshotRecord>) {
  const byTargetUid = new Map<string, Map<string, Set<string>>>(); // targetUid -> achievementKey -> cited target version keys
  for (const a of achievements) {
    for (const k of a.links || []) {
      const t = all[k];
      if (!t) continue;
      let m = byTargetUid.get(t.uid);
      if (!m) { m = new Map(); byTargetUid.set(t.uid, m); }
      let keys = m.get(a.key);
      if (!keys) { keys = new Set(); m.set(a.key, keys); }
      keys.add(k);
    }
  }
  const byKey = new Map(achievements.map((a) => [a.key, a]));
  return { byTargetUid, byKey };
}

export function achievementsForExperience(
  exp: SnapshotRecord,
  map: ReturnType<typeof buildAchievementLinkMap>,
  ctx: RelationIndex,
): RelatedAchievement[] {
  const out: RelatedAchievement[] = [];
  const direct = map.byTargetUid.get(exp.uid);
  const expLinks = exp.links || [];
  const linkedAchUids = new Set(expLinks.map((k) => ctx.all[k]?.uid).filter(Boolean) as string[]);
  if (direct) {
    for (const [akey, keys] of direct) {
      const a = map.byKey.get(akey);
      if (!a) continue;
      const citedKeys = [...keys];
      out.push({
        achievement: a, citedKeys, exact: citedKeys.includes(exp.key),
        otherVersions: citedKeys.filter((k) => k !== exp.key),
        linkedByExperience: linkedAchUids.has(a.uid),
      });
    }
  }
  for (const k of expLinks) {
    const t = ctx.all[k];
    if (!t || !isAchievementLike(t)) continue;
    const a = map.byKey.get(t.key) ?? map.byKey.get(ctx.latestByUid.get(t.uid)?.key ?? "");
    if (a && !out.some((x) => x.achievement.key === a.key)) {
      out.push({ achievement: a, citedKeys: [], exact: false, otherVersions: [], linkedByExperience: true });
    }
  }
  return out.sort((x, y) => Number(y.exact) - Number(x.exact) || (y.achievement.created || "").localeCompare(x.achievement.created || ""));
}

// ────────── Archive heatmap & trend model ──────────

export type Granularity = "month" | "quarter" | "year";
export type TimeBasis = "created" | "when";

export interface HeatColumn { key: string; label: string; special?: "older" | "undated" }
export interface HeatmapModel {
  rowKinds: string[];
  cols: HeatColumn[];
  max: number;
  grandTotal: number;
  colTotals: Map<string, number>;
  rowTotals: Map<string, number>;
  cells: Map<string, SnapshotRecord[]>;      // `${kind}|${colKey}` -> records, sorted newest first
  colRecords: Map<string, SnapshotRecord[]>; // colKey -> all records in that column
  foldedOlder: number;
  undatedBreakdown: Array<{ label: string; value: number; color: string }>;
}

const monthIndex = (y: number, m: number) => y * 12 + (m - 1);
function bucketParts(key: string, gran: Granularity): [number, number] | null {
  if (gran === "year") {
    const y = Number(key);
    return validYear(y) ? [y, 1] : null;
  }
  if (gran === "quarter") {
    const m = key.match(/^(\d{4})-Q([1-4])$/);
    return m ? [Number(m[1]), (Number(m[2]) - 1) * 3 + 1] : null;
  }
  const m = key.match(/^(\d{4})-(\d{2})$/);
  return m && validMonth(Number(m[2])) ? [Number(m[1]), Number(m[2])] : null;
}
function makeBucketKey(y: number, m: number, gran: Granularity): string {
  if (gran === "year") return String(y);
  if (gran === "quarter") return `${y}-Q${Math.floor((m - 1) / 3) + 1}`;
  return `${y}-${pad2(m)}`;
}

function savedBucket(r: SnapshotRecord, gran: Granularity): string | null {
  const prefix = r.created?.match(/^(\d{4})-(\d{2})(?:-(\d{2}))?/);
  if (prefix && validYear(Number(prefix[1])) && validMonth(Number(prefix[2]))) {
    return makeBucketKey(Number(prefix[1]), Number(prefix[2]), gran);
  }
  const ts = Date.parse(r.created);
  if (Number.isNaN(ts)) return null;
  const d = new Date(ts);
  return makeBucketKey(d.getFullYear(), d.getMonth() + 1, gran);
}

function whenBucket(p: ParsedWhen, gran: Granularity): string | null {
  if (p.axisYear === null) return null; // spans, life stages and blank never forced into a single year
  if (gran === "year") return String(p.axisYear);
  if (p.month === null) return null;    // month/quarter axis only places records that actually name a month
  return makeBucketKey(p.axisYear, p.month, gran);
}

export function buildHeatmap(
  records: SnapshotRecord[],
  kindsOrder: string[],
  opts: { basis: TimeBasis; gran: Granularity; maxCols?: number; whenCache?: Map<string, ParsedWhen> },
): HeatmapModel {
  const maxCols = opts.maxCols ?? 24;
  const bucketOf = (r: SnapshotRecord) => {
    if (opts.basis === "created") return savedBucket(r, opts.gran);
    const p = opts.whenCache?.get(r.key) ?? parseFuzzyWhen(r.when, r.created);
    return whenBucket(p, opts.gran);
  };
  const ordinaryKeys = new Set<string>();
  const rowMap = new Map<string, SnapshotRecord[]>();
  const bucketsByRow = new Map<string, Map<string, SnapshotRecord[]>>();
  let undatedTotal = 0;

  for (const r of records) {
    const b = bucketOf(r);
    if (b === null) undatedTotal++;
    else ordinaryKeys.add(b);
    let row = bucketsByRow.get(r.kind);
    if (!row) { row = new Map(); bucketsByRow.set(r.kind, row); }
    const ck = b ?? "__undated";
    const arr = row.get(ck);
    if (arr) arr.push(r); else row.set(ck, [r]);
    const rr = rowMap.get(r.kind);
    if (rr) rr.push(r); else rowMap.set(r.kind, [r]);
  }

  const cols: HeatColumn[] = [];
  let foldedOlder = 0;
  const parsedKeys = [...ordinaryKeys].map((k) => ({ k, ym: bucketParts(k, opts.gran) })).filter((x): x is { k: string; ym: [number, number] } => !!x.ym);
  parsedKeys.sort((a, b) => a.ym[0] - b.ym[0] || a.ym[1] - b.ym[1]);
  const rawBuckets: string[] = [];
  if (parsedKeys.length) {
    if (opts.gran === "year") {
      const minY = parsedKeys[0].ym[0], maxY = parsedKeys[parsedKeys.length - 1].ym[0];
      for (let y = minY; y <= maxY; y++) rawBuckets.push(String(y));
    } else {
      const step = opts.gran === "month" ? 1 : 3;
      let [y, m] = parsedKeys[0].ym;
      const [ey, em] = parsedKeys[parsedKeys.length - 1].ym;
      const endIdx = monthIndex(ey, em);
      while (monthIndex(y, m) <= endIdx && rawBuckets.length < 2000) {
        rawBuckets.push(makeBucketKey(y, m, opts.gran));
        m += step;
        while (m > 12) { y += 1; m -= 12; }
      }
    }
  }
  let axis = rawBuckets;
  if (rawBuckets.length > maxCols) {
    axis = rawBuckets.slice(rawBuckets.length - maxCols);
    const keep = new Set(axis);
    for (const row of bucketsByRow.values()) {
      const olderAll: SnapshotRecord[] = [];
      for (const [ck, list] of [...row.entries()]) {
        if (ck === "__undated" || keep.has(ck)) continue;
        olderAll.push(...list);
        row.delete(ck);
      }
      if (olderAll.length) row.set("__older", olderAll.sort((a, b) => (b.created || "").localeCompare(a.created || "")));
    }
    foldedOlder = [...bucketsByRow.values()].reduce((s, row) => s + (row.get("__older")?.length ?? 0), 0);
    cols.push({ key: "__older", label: "更早", special: "older" });
  }
  for (const k of axis) cols.push({ key: k, label: k });
  if (undatedTotal > 0) {
    cols.push({
      key: "__undated",
      label: opts.basis === "created" ? "无法解析" : opts.gran === "year" ? "区间/未填" : "模糊/未填",
      special: "undated",
    });
  }

  const presentKinds = [...kindsOrder.filter((k) => rowMap.has(k)), ...[...rowMap.keys()].filter((k) => !kindsOrder.includes(k))];
  const cells = new Map<string, SnapshotRecord[]>();
  const colRecords = new Map<string, SnapshotRecord[]>();
  const colTotals = new Map<string, number>();
  const rowTotals = new Map<string, number>();
  let max = 1;
  for (const col of cols) {
    colTotals.set(col.key, 0);
    colRecords.set(col.key, []);
  }
  for (const kind of presentKinds) {
    const row = bucketsByRow.get(kind)!;
    rowTotals.set(kind, rowMap.get(kind)!.length);
    for (const col of cols) {
      const list = row.get(col.key) ?? [];
      list.sort((a, b) => (b.created || "").localeCompare(a.created || ""));
      if (list.length) cells.set(`${kind}|${col.key}`, list);
      max = Math.max(max, list.length);
      colTotals.set(col.key, (colTotals.get(col.key) ?? 0) + list.length);
      colRecords.get(col.key)!.push(...list);
    }
  }
  for (const col of cols) colRecords.get(col.key)!.sort((a, b) => (b.created || "").localeCompare(a.created || ""));

  const undatedBreakdown: Array<{ label: string; value: number; color: string }> = [];
  if (undatedTotal > 0) {
    if (opts.basis === "created") {
      undatedBreakdown.push({ label: "保存时间无法解析", value: undatedTotal, color: WARN });
    } else {
      const counts: Record<WhenCategory, number> = { exactDM: 0, yearApprox: 0, range: 0, stage: 0, blank: 0 };
      for (const r of records) {
        if (bucketOf(r) !== null) continue;
        counts[whenCategory(parseFuzzyWhen(r.when, r.created))]++;
      }
      for (const m of WHEN_CATEGORY_META) {
        if (m.key === "all") continue;
        if (counts[m.key] > 0) undatedBreakdown.push({ label: m.label, value: counts[m.key], color: m.color });
      }
    }
  }
  return { rowKinds: presentKinds, cols, max, grandTotal: records.length, colTotals, rowTotals, cells, colRecords, foldedOlder, undatedBreakdown };
}

export interface KindStat {
  key: string;
  count: number;
  firstSaved: string;
  lastSaved: string;
  daysSinceSave: number | null;
  approxOrMissingWhen: number;
  minWhenYear: number | null;
  maxWhenYear: number | null;
  linksOut: number;
  citedIn: number;
}

export function kindStats(records: SnapshotRecord[], kindsOrder: string[], now: number, ctx: RelationIndex): KindStat[] {
  const map = new Map<string, KindStat>();
  const uniq = [...new Set([...kindsOrder, ...records.map((r) => r.kind)])];
  for (const k of uniq) {
    map.set(k, { key: k, count: 0, firstSaved: "", lastSaved: "", daysSinceSave: null, approxOrMissingWhen: 0, minWhenYear: null, maxWhenYear: null, linksOut: 0, citedIn: 0 });
  }
  for (const r of records) {
    const s = map.get(r.kind)!;
    s.count++;
    if (r.created && (!s.firstSaved || r.created < s.firstSaved)) s.firstSaved = r.created;
    if (r.created && (!s.lastSaved || r.created > s.lastSaved)) s.lastSaved = r.created;
    const p = parseFuzzyWhen(r.when, r.created);
    if (whenCategory(p) !== "exactDM") s.approxOrMissingWhen++;
    if (p.axisYear !== null) {
      s.minWhenYear = s.minWhenYear === null ? p.axisYear : Math.min(s.minWhenYear, p.axisYear);
      s.maxWhenYear = s.maxWhenYear === null ? p.axisYear : Math.max(s.maxWhenYear, p.axisYear);
    }
    s.linksOut += (r.links || []).length;
    s.citedIn += ctx.uidBacklinks.get(r.uid)?.length ?? 0;
  }
  for (const s of map.values()) {
    const ts = Date.parse(s.lastSaved);
    s.daysSinceSave = Number.isNaN(ts) ? null : Math.max(0, Math.floor((now - ts) / DAY));
  }
  return uniq.map((k) => map.get(k)!);
}

// Ported from src/app/corpus/CorpusViews.tsx (recencyPos, recencyLanes) and src/app/review/ReviewViews.tsx (columnHeight)
export function recencyPos(days: number): number {
  return Math.max(0, Math.min(1, Math.log1p(Math.max(0, days)) / Math.log1p(730)));
}

export function recencyLanes(xs: readonly number[], gap: number, lanes: number): number[] {
  const placed: Array<{ x: number; lane: number }> = [];
  return xs.map((x) => {
    let lane = 0;
    while (lane < lanes - 1 && placed.some((p) => p.lane === lane && Math.abs(p.x - x) < gap)) lane++;
    placed.push({ x, lane });
    return lane;
  });
}

export function columnHeight(value: number, max: number, height: number): number {
  if (!(value > 0)) return 0;
  return Math.max(4, Math.round((value / Math.max(1, max)) * height));
}

// ────────── People network: explicit links only, version-aware ──────────

/** A stored link between a person and another record, recording where the link lives and which exact versions it joins. */
export interface PersonWitness {
  srcKey: string;            // record whose `links` array holds this edge
  dstKey: string;            // exact key stored inside that `links` array
  direction: "out" | "in";   // out: 人物本人 links 指向对方; in: 对方记录 links 指向人物
}

export interface PersonNeighbor {
  uid: string;
  kind: string;
  latest?: SnapshotRecord;
  citedNeighborKeys: Set<string>; // exact versions of the neighbor record involved in links with this person
  witnesses: PersonWitness[];     // capped at MAX_WITNESSES; totalWitnesses counts all
  totalWitnesses: number;
}

export function describeWitness(w: PersonWitness, ctx: RelationIndex) {
  const src = ctx.all[w.srcKey], dst = ctx.all[w.dstKey];
  const srcVer = src ? `v${src.version}` : "缺失", dstVer = dst ? `v${dst.version}` : "缺失";
  const text = w.direction === "out" ? `人物记录（${srcVer}）关联了对方（${dstVer}）` : `对方记录（${srcVer}）反向引用了人物（${dstVer}）`;
  return { text, holderKey: w.srcKey, otherKey: w.dstKey };
}

const MAX_WITNESSES = 8;
const PAIR_ENUM_CAP = 40;

export interface PeoplePairSummary {
  a: string;
  b: string;
  sharedExp: number;
  sharedOther: number;
  direct: boolean;
}

export interface SharedRecordDetail {
  uid: string;
  kind: string;
  latest?: SnapshotRecord;
  fromA: PersonNeighbor;
  fromB: PersonNeighbor;
  sameExactVersion: boolean; // both sides touch at least one identical exact version of this record
}

export interface PeopleGraphModel {
  allPeople: SnapshotRecord[]; // every latest 人物 in rows, sorted by connection strength (deterministic)
  byUid: Map<string, SnapshotRecord>;
  neighbors: Map<string, Map<string, PersonNeighbor>>; // personUid -> neighborUid -> PersonNeighbor
  degrees: Map<string, { personDegree: number; expDegree: number; recordDegree: number; citations: number }>;
  edges: PeoplePairSummary[]; // edges for connected pairs (capped at 3000 by weight for drawing safety)
  totalPairCount: number;
  topPairs: PeoplePairSummary[]; // top 12 pairs with shared experiences or direct links
  stats: {
    totalPeople: number;
    connectedPeople: number;
    isolatedPeople: number;
    personPairs: number;
    connectedExpPeople: number;
    sharedExpPairs: number;
    skippedDenseRecords: number;
  };
}

export function buildPeopleGraph(rows: SnapshotRecord[], ctx: RelationIndex): PeopleGraphModel {
  const people = rows.filter((r) => r.kind === "人物");
  const byUid = new Map(people.map((p) => [p.uid, p]));
  const personUids = new Set(byUid.keys());
  const neighbors = new Map<string, Map<string, PersonNeighbor>>();
  for (const uid of personUids) neighbors.set(uid, new Map());

  const addEdge = (personUid: string, neighborUid: string, srcKey: string, dstKey: string, direction: "out" | "in", neighborCitedKey: string) => {
    const map = neighbors.get(personUid);
    if (!map || personUid === neighborUid) return;
    let n = map.get(neighborUid);
    if (!n) {
      const t = ctx.latestByUid.get(neighborUid);
      n = { uid: neighborUid, kind: t?.kind ?? "未知", latest: t, citedNeighborKeys: new Set(), witnesses: [], totalWitnesses: 0 };
      map.set(neighborUid, n);
    }
    n.totalWitnesses++;
    n.citedNeighborKeys.add(neighborCitedKey);
    if (n.witnesses.length < MAX_WITNESSES) n.witnesses.push({ srcKey, dstKey, direction });
  };

  for (const src of rows) {
    for (const key of src.links || []) {
      const dst = ctx.all[key];
      if (!dst || dst.uid === src.uid) continue; // ignore missing or self links as backend validate does
      if (src.kind === "人物" && personUids.has(src.uid)) addEdge(src.uid, dst.uid, src.key, key, "out", key);
      if (dst.kind === "人物" && personUids.has(dst.uid)) addEdge(dst.uid, src.uid, src.key, key, "in", src.key);
    }
  }

  const peopleByNeighbor = new Map<string, string[]>();
  for (const [pUid, map] of neighbors) {
    for (const n of map.values()) {
      if (n.kind === "人物") continue;
      const list = peopleByNeighbor.get(n.uid);
      if (list) list.push(pUid); else peopleByNeighbor.set(n.uid, [pUid]);
    }
  }
  for (const list of peopleByNeighbor.values()) list.sort();

  const pairMap = new Map<string, PeoplePairSummary>();
  let skippedDenseRecords = 0;
  for (const [nUid, pList] of peopleByNeighbor) {
    const kind = ctx.latestByUid.get(nUid)?.kind ?? "";
    const isExp = kind === "经历";
    if (pList.length > PAIR_ENUM_CAP) { skippedDenseRecords++; continue; }
    for (let i = 0; i < pList.length; i++) {
      for (let j = i + 1; j < pList.length; j++) {
        const a = pList[i], b = pList[j];
        const pk = a + "|" + b;
        let pair = pairMap.get(pk);
        if (!pair) { pair = { a, b, sharedExp: 0, sharedOther: 0, direct: false }; pairMap.set(pk, pair); }
        if (isExp) pair.sharedExp++; else pair.sharedOther++;
      }
    }
  }
  for (const pUid of [...personUids].sort()) {
    for (const n of neighbors.get(pUid)!.values()) {
      if (n.kind !== "人物" || !personUids.has(n.uid) || pUid >= n.uid) continue;
      const pk = pUid + "|" + n.uid;
      let pair = pairMap.get(pk);
      if (!pair) { pair = { a: pUid, b: n.uid, sharedExp: 0, sharedOther: 0, direct: false }; pairMap.set(pk, pair); }
      pair.direct = true;
    }
  }

  const allPairs = [...pairMap.values()].sort((x, y) =>
    (y.sharedExp + y.sharedOther) - (x.sharedExp + x.sharedOther) || Number(y.direct) - Number(x.direct) || x.a.localeCompare(y.a));
  const edges = allPairs.length > 3000 ? allPairs.slice(0, 3000) : allPairs;

  const personDegree = new Map<string, number>();
  for (const pair of allPairs) {
    personDegree.set(pair.a, (personDegree.get(pair.a) ?? 0) + 1);
    personDegree.set(pair.b, (personDegree.get(pair.b) ?? 0) + 1);
  }

  const degrees = new Map<string, { personDegree: number; expDegree: number; recordDegree: number; citations: number }>();
  let isolatedPeople = 0, connectedExpPeople = 0, sharedExpPairs = 0;
  for (const pair of allPairs) if (pair.sharedExp > 0) sharedExpPairs++;
  for (const p of people) {
    const map = neighbors.get(p.uid)!;
    let expDegree = 0, recordDegree = 0;
    for (const n of map.values()) {
      if (n.kind === "经历") { expDegree++; recordDegree++; }
      else if (n.kind !== "人物") recordDegree++;
    }
    degrees.set(p.uid, {
      personDegree: personDegree.get(p.uid) ?? 0,
      expDegree, recordDegree,
      citations: ctx.uidBacklinks.get(p.uid)?.length ?? 0,
    });
    if (map.size === 0) isolatedPeople++;
    if (expDegree > 0) connectedExpPeople++;
  }

  const allPeople = [...people].sort((x, y) => {
    const dx = degrees.get(x.uid)!, dy = degrees.get(y.uid)!;
    return (dy.personDegree * 2 + dy.expDegree) - (dx.personDegree * 2 + dx.expDegree) || x.key.localeCompare(y.key);
  });

  return {
    allPeople, byUid, neighbors, degrees, edges, totalPairCount: allPairs.length,
    topPairs: allPairs.filter((p) => p.sharedExp > 0 || p.direct).slice(0, 12),
    stats: {
      totalPeople: people.length,
      connectedPeople: people.length - isolatedPeople,
      isolatedPeople,
      personPairs: allPairs.length,
      connectedExpPeople,
      sharedExpPairs,
      skippedDenseRecords,
    },
  };
}

export function directNeighborsOf(model: PeopleGraphModel, uid: string): PersonNeighbor[] {
  const map = model.neighbors.get(uid);
  if (!map) return [];
  return [...map.values()].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "经历" ? -1 : b.kind === "经历" ? 1 : a.kind.localeCompare(b.kind);
    return (b.latest?.created ?? "").localeCompare(a.latest?.created ?? "");
  });
}

export function sharedBetween(model: PeopleGraphModel, a: string, b: string): SharedRecordDetail[] {
  const ma = model.neighbors.get(a), mb = model.neighbors.get(b);
  if (!ma || !mb) return [];
  const out: SharedRecordDetail[] = [];
  for (const [uid, fromA] of ma) {
    if (fromA.kind === "人物") continue;
    const fromB = mb.get(uid);
    if (!fromB) continue;
    let sameExactVersion = false;
    for (const k of fromA.citedNeighborKeys) if (fromB.citedNeighborKeys.has(k)) { sameExactVersion = true; break; }
    out.push({ uid, kind: fromA.kind, latest: fromA.latest, fromA, fromB, sameExactVersion });
  }
  return out.sort((x, y) => (x.kind === "经历" ? 0 : 1) - (y.kind === "经历" ? 0 : 1) || (y.latest?.created ?? "").localeCompare(x.latest?.created ?? ""));
}

export function peopleAdjacency(model: PeopleGraphModel): Map<string, Set<string>> {
  const adj = new Map<string, Set<string>>();
  for (const p of model.allPeople) adj.set(p.uid, new Set());
  for (const e of model.edges) {
    adj.get(e.a)?.add(e.b);
    adj.get(e.b)?.add(e.a);
  }
  return adj;
}

export function litNeighborhood(adj: Map<string, Set<string>>, focus: string | null, hops = 1): Set<string> | null {
  if (!focus || !adj.has(focus)) return null;
  const seen = new Set([focus]);
  let frontier = [focus];
  for (let h = 0; h < hops; h++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const nb of adj.get(id) ?? []) {
        if (!seen.has(nb)) { seen.add(nb); next.push(nb); }
      }
    }
    frontier = next;
  }
  return seen;
}

// Deterministic PRNG ported from upstream src/components/cloud/cloud-core.ts (mulberry32, hashStr)
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

// ────────── Deterministic constellation layout & collision-free CJK labels ──────────
// Adapted from src/app/memory/graph/StaticConstellation.tsx (box sizing, label placement) and
// src/components/wiki/KnowledgeGraph.tsx (golden-angle spiral seed placement).

export interface NetBox { w: number; h: number }
export interface NetPos { id: string; x: number; y: number; r: number }
export interface NetLayout { box: NetBox; pos: Map<string, NetPos>; ring: { cx: number; cy: number; rx: number; ry: number } }

const GOLDEN = Math.PI * (3 - Math.sqrt(5));
const CAPTION = 28;

export function layoutPeopleNetwork(
  nodes: Array<{ id: string; degree: number }>,
  edges: Array<{ a: string; b: string; weight: number }>,
  box: NetBox = { w: 800, h: 460 },
): NetLayout {
  const w = Math.max(220, Math.round(box.w)), h = Math.max(260, Math.round(box.h));
  const n = nodes.length;
  const cx = w / 2, cy = (h - CAPTION) / 2 + 6;
  const rx = w * 0.34, ry = (h - CAPTION) * 0.33;
  if (!n) return { box: { w, h }, pos: new Map(), ring: { cx, cy, rx, ry } };

  const sorted = [...nodes].sort((a, b) => b.degree - a.degree || a.id.localeCompare(b.id));
  const xy = new Map<string, [number, number]>();
  const spread = Math.min(rx, ry) * (n === 1 ? 0 : 0.92);
  sorted.forEach((node, i) => {
    const rnd = mulberry32(hashStr(node.id));
    const rad = n === 1 ? 0 : spread * Math.sqrt((i + 0.5) / n);
    const a = i * GOLDEN + rnd() * 0.5;
    xy.set(node.id, [cx + Math.cos(a) * rad * (rx / Math.max(1, ry)), cy + Math.sin(a) * rad]);
  });

  const drawnIds = new Set(sorted.map((s) => s.id));
  const eList = edges.filter((e) => drawnIds.has(e.a) && drawnIds.has(e.b));
  const minDist = Math.min(58, Math.max(26, Math.sqrt((w * h) / Math.max(n, 1)) * 0.32));
  const iters = n <= 90 ? 70 : 40;
  for (let it = 0; it < iters; it++) {
    const disp = new Map<string, [number, number]>(sorted.map((s) => [s.id, [0, 0]]));
    for (let i = 0; i < sorted.length; i++) {
      const a = xy.get(sorted[i].id)!;
      for (let j = i + 1; j < sorted.length; j++) {
        const b = xy.get(sorted[j].id)!;
        let dx = a[0] - b[0], dy = a[1] - b[1];
        let d2 = dx * dx + dy * dy;
        if (d2 < 1) { dx = 0.7 * (i - j); dy = 0.3; d2 = dx * dx + dy * dy; }
        if (d2 > minDist * minDist * 5) continue;
        const d = Math.sqrt(d2);
        const push = ((minDist - d) / d) * 0.32;
        const f = push > 0 ? push : -0.004 / d;
        disp.get(sorted[i].id)![0] += dx * f; disp.get(sorted[i].id)![1] += dy * f;
        disp.get(sorted[j].id)![0] -= dx * f; disp.get(sorted[j].id)![1] -= dy * f;
      }
    }
    const ideal = minDist * 1.8;
    for (const e of eList) {
      const a = xy.get(e.a)!, b = xy.get(e.b)!;
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const target = ideal / (1 + 0.25 * Math.log1p(e.weight));
      const pull = (d - target) / d * 0.045;
      disp.get(e.a)![0] += dx * pull; disp.get(e.a)![1] += dy * pull;
      disp.get(e.b)![0] -= dx * pull; disp.get(e.b)![1] -= dy * pull;
    }
    for (const s of sorted) {
      const p = xy.get(s.id)!, dp = disp.get(s.id)!;
      p[0] = Math.max(28, Math.min(w - 28, p[0] + dp[0] * 0.9 + (cx - p[0]) * 0.02));
      p[1] = Math.max(24, Math.min(h - CAPTION - 18, p[1] + dp[1] * 0.9 + (cy - p[1]) * 0.02));
    }
  }

  const maxDeg = Math.max(1, ...sorted.map((s) => s.degree));
  const pos = new Map<string, NetPos>();
  for (const s of sorted) {
    const p = xy.get(s.id)!;
    pos.set(s.id, { id: s.id, x: p[0], y: p[1], r: 4.5 + 7 * Math.sqrt(s.degree / maxDeg) });
  }
  return { box: { w, h }, pos, ring: { cx, cy, rx, ry } };
}

export function charWidth(ch: string, size: number): number {
  const c = ch.codePointAt(0) ?? 0;
  return c >= 0x2e80 ? size : size * 0.58;
}
export function estWidth(text: string, size: number): number {
  let sum = 0;
  for (const ch of text) sum += charWidth(ch, size);
  return sum;
}

/** Wrap a title into one or two lines measured by glyph width (CJK ~1em, latin ~0.58em). Adapted from StaticConstellation titleLines. */
export function wrapTitleLines(title: string, size: number, availWidth: number): string[] {
  const t = title.replace(/\s+/g, " ").trim();
  if (estWidth(t, size) <= availWidth) return [t];
  const lines: string[] = [];
  let cur = "", consumed = 0;
  const chars = Array.from(t);
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (cur && estWidth(cur + ch, size) > availWidth) {
      lines.push(cur.trim());
      consumed = i;
      cur = "";
      if (lines.length === 2) { consumed = i; break; }
    }
    if (!(ch === " " && !cur)) cur += ch;
  }
  if (cur && lines.length < 2) {
    lines.push(cur.trim());
    consumed = chars.length;
  } else if (lines.length === 2) {
    const rem = chars.slice(consumed).join("").trim();
    const last = lines[1];
    const lastChars = Array.from(last);
    lines[1] = lastChars.slice(0, Math.max(1, lastChars.length - (rem ? 1 : 0))).join("") + (rem ? "…" : "");
  }
  return lines.filter(Boolean).slice(0, 2);
}

export interface NetLabel {
  key: string;
  x: number;
  y: number;
  anchor: "start" | "middle" | "end";
  size: number;
  lines: string[];
  color: string;
  strong: boolean;
}

const L_PAD = 10;
function labelRect(l: NetLabel): [number, number, number, number] {
  const w = Math.max(...l.lines.map((s) => estWidth(s, l.size)));
  const x0 = l.anchor === "start" ? l.x : l.anchor === "end" ? l.x - w : l.x - w / 2;
  const y0 = l.y - l.size * 0.9;
  return [x0 - 4, y0, x0 + w + 4, y0 + l.lines.length * l.size * 1.25 + 3];
}
const rectsOverlap = (a: number[], b: number[]) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

/** Place focused/priority labels first; drop optional labels that would collide or leave the box. Pure. */
export function placeNetworkLabels(
  layout: NetLayout,
  orderedIds: string[],
  titleOf: (id: string) => string,
  opts: { maxLabels?: number; mustDrawIds?: ReadonlySet<string>; narrow?: boolean } = {},
): NetLabel[] {
  const { w, h } = layout.box;
  const narrow = opts.narrow ?? w < 520;
  const maxLabels = opts.maxLabels ?? (narrow ? 8 : 24);
  const mustDraw = opts.mustDrawIds ?? new Set<string>();
  const placed: number[][] = [];
  const out: NetLabel[] = [];
  const avail = narrow ? Math.min(140, w * 0.38) : Math.min(180, w * 0.28);

  for (const id of orderedIds) {
    if (out.length >= maxLabels && !mustDraw.has(id)) continue;
    if (out.some((l) => l.key === id)) continue;
    const p = layout.pos.get(id);
    if (!p) continue;
    const size = mustDraw.has(id) || narrow ? 12.5 : 11.5;
    const lines = wrapTitleLines(titleOf(id), size, avail);
    const preferLeft = p.x > w * 0.56;
    const candidates: Array<{ x: number; y: number; anchor: NetLabel["anchor"] }> = [];
    for (const side of preferLeft ? ["left", "right", "top"] : ["right", "left", "top"]) {
      if (side === "right") candidates.push({ x: p.x + p.r + 5, y: p.y - 4, anchor: "start" });
      else if (side === "left") candidates.push({ x: p.x - p.r - 5, y: p.y - 4, anchor: "end" });
      else candidates.push({ x: p.x, y: p.y - p.r - 8, anchor: "middle" });
    }
    const clamp = (c: { x: number; y: number; anchor: NetLabel["anchor"] }) => {
      const l: NetLabel = { key: id, x: c.x, y: c.y, anchor: c.anchor, size, lines, color: mustDraw.has(id) ? "var(--halo)" : "var(--bone)", strong: mustDraw.has(id) };
      const [x0, , x1] = labelRect(l);
      if (x0 < L_PAD) l.x += L_PAD - x0;
      if (x1 > w - L_PAD) l.x -= x1 - (w - L_PAD);
      return l;
    };
    let chosen: NetLabel | null = null;
    const must = mustDraw.has(id);
    for (const c of candidates) {
      for (const dy of [0, -14, 14, -26, 26]) {
        const l = clamp({ x: c.x, y: Math.min(h - CAPTION - 2, Math.max(L_PAD + 10, c.y + dy)), anchor: c.anchor });
        const r = labelRect(l);
        if (r[3] > h - CAPTION - 2) continue;
        if (!placed.some((pRect) => rectsOverlap(pRect, r))) { chosen = l; break; }
      }
      if (chosen) break;
    }
    if (!chosen && must) chosen = clamp(candidates[2] || candidates[0]);
    if (chosen) { placed.push(labelRect(chosen)); out.push(chosen); }
  }
  return out;
}

// ────────── Judgment status, evidence health & review lanes ──────────

export type JudgmentLane = "review" | "check" | "pending" | "confirmed" | "withdrawn" | "other";
export const JUDGMENT_LANES: Array<{ key: JudgmentLane; title: string; hint: string; color: string }> = [
  { key: "review", title: "依据有新版", hint: "后端标记待复核（r.review）：所引版本已有更新版，旧链接保留不自动替换", color: WARN },
  { key: "check", title: "引用需检查", hint: "未触发 r.review，但含已撤回引用、依据缺失、记录无效或缺少经历依据", color: BAD },
  { key: "pending", title: "待确认", hint: "状态为「待确认」，依据为当前版且无撤回/缺失问题", color: "var(--series-2)" },
  { key: "confirmed", title: "已确认", hint: "状态为「已确认」，依据为当前版且无撤回/缺失问题", color: GOOD },
  { key: "other", title: "其他状态", hint: "状态不在档案标准三态中的记录", color: "var(--series-5)" },
];

export interface JudgmentProfile {
  record: SnapshotRecord;
  state: string;
  review: boolean;
  links: EvidenceLink[];
  expCount: number;
  expCurrent: number;
  expStale: number;
  unconfirmedRefs: number;
  withdrawnRefs: number;
  nonExpRefs: number;
  missingRefs: number;
  invalidRefs: number;
  hasExpBasis: boolean;
  lane: JudgmentLane;
  citedExpUids: Set<string>;
  citedExpKeys: Set<string>;
}

export function judgmentProfile(r: SnapshotRecord, ctx: RelationIndex): JudgmentProfile {
  const links = (r.links || []).map((k) => ctx.evidenceLink(r, k));
  const expLinks = links.filter((l) => l.role === "experience");
  const expCount = expLinks.length;
  const expStale = expLinks.filter((l) => l.stale).length;
  const withdrawnRefs = links.filter((l) => l.code === "withdrawn").length;
  const missingRefs = links.filter((l) => l.code === "missing").length;
  const invalidRefs = links.filter((l) => l.code === "invalid_record" || l.code === "bad_key").length;
  const nonExpRefs = links.filter((l) => l.code === "unsupported_kind").length;
  const unconfirmedRefs = links.filter((l) => l.code === "judgment_unconfirmed").length;
  const hasExpBasis = expCount > 0;
  const review = r.review && r.state !== "已撤回";
  let lane: JudgmentLane;
  if (r.state === "已撤回") lane = "withdrawn";
  else if (review) lane = "review";
  else if (withdrawnRefs > 0 || missingRefs > 0 || invalidRefs > 0 || !hasExpBasis) lane = "check";
  else if (r.state === "待确认") lane = "pending";
  else if (r.state === "已确认") lane = "confirmed";
  else lane = "other";
  return {
    record: r, state: r.state, review, links, expCount,
    expCurrent: expCount - expStale, expStale,
    unconfirmedRefs, withdrawnRefs, nonExpRefs, missingRefs, invalidRefs, hasExpBasis, lane,
    citedExpUids: new Set(expLinks.map((l) => l.target!.uid)),
    citedExpKeys: new Set(expLinks.map((l) => l.key)),
  };
}

export type JudgmentFlagKey = "clean" | "review" | "withdrawnRef" | "unconfirmedRef" | "nonExpRef" | "noExpBasis";

export function judgmentHasFlag(p: JudgmentProfile, flag: JudgmentFlagKey): boolean {
  switch (flag) {
    case "clean": return p.lane === "pending" || p.lane === "confirmed";
    case "review": return p.review;
    case "withdrawnRef": return p.withdrawnRefs > 0;
    case "unconfirmedRef": return p.unconfirmedRefs > 0;
    case "nonExpRef": return p.nonExpRefs > 0;
    case "noExpBasis": return !p.hasExpBasis;
  }
}

export const JUDGMENT_FLAGS: Array<{ key: JudgmentFlagKey; label: string; short: string; color: string }> = [
  { key: "clean", label: "依据当前且无阻断问题", short: "当前", color: GOOD },
  { key: "review", label: "依据有新版（r.review）", short: "有新版", color: WARN },
  { key: "withdrawnRef", label: "引用已撤回判断", short: "引撤回", color: BAD },
  { key: "unconfirmedRef", label: "引用待确认判断", short: "未确认", color: INFER },
  { key: "nonExpRef", label: "含非经历补充关联", short: "非经历", color: "var(--series-5)" },
  { key: "noExpBasis", label: "缺少经历依据", short: "缺经历", color: BAD },
];

// Adapted from src/app/review/ReviewViews.tsx ageParts (Chinese labels; caller states created-time basis)
export const AGE_BUCKETS: Array<{ key: string; label: string; max: number; color: string }> = [
  { key: "d1", label: "近 24 小时", max: 1, color: "var(--series-3)" },
  { key: "w1", label: "1–7 天", max: 7, color: "var(--series-2)" },
  { key: "m1", label: "8–30 天", max: 30, color: "var(--series-4)" },
  { key: "m3", label: "1–3 个月", max: 90, color: "var(--series-5)" },
  { key: "old", label: "更早", max: Infinity, color: "var(--warn)" },
];

export function ageBucketOf(created: string, now: number): string | null {
  const t = Date.parse(created);
  if (Number.isNaN(t)) return null;
  const d = (now - t) / DAY;
  const found = AGE_BUCKETS.find((e) => d < e.max);
  return (found ?? AGE_BUCKETS[AGE_BUCKETS.length - 1]).key;
}

export function createdAgeParts(records: Array<{ created: string }>, now: number): Array<{ key: string; label: string; value: number; color: string }> {
  const out = AGE_BUCKETS.map((e) => ({ key: e.key, label: e.label, value: 0, color: e.color }));
  for (const r of records) {
    const k = ageBucketOf(r.created, now);
    if (k === null) continue;
    const item = out.find((e) => e.key === k);
    if (item) item.value++;
  }
  return out;
}

export interface ExpCitationStat {
  uid: string;
  latest?: SnapshotRecord;
  activeCitations: number;       // unique non-withdrawn judgments citing any version of this experience
  currentVersionCitations: number; // unique non-withdrawn judgments citing this latest version key (may overlap above counts? no: subset of active)
  staleInvolvedCitations: number;  // unique non-withdrawn judgments citing an older version key (overlaps with currentVersionCitations if both cited)
  withdrawnCitations: number;
}

export function experienceCitationStats(rows: SnapshotRecord[], ctx: RelationIndex): ExpCitationStat[] {
  const acc = new Map<string, { uid: string; active: Set<string>; cur: Set<string>; stale: Set<string>; withdrawn: Set<string> }>();
  for (const r of rows) {
    if (r.kind !== "判断") continue;
    const withdrawn = r.state === "已撤回";
    for (const k of r.links || []) {
      const t = ctx.all[k];
      if (!t || t.kind !== "经历" || t.uid === r.uid) continue;
      let a = acc.get(t.uid);
      if (!a) { a = { uid: t.uid, active: new Set(), cur: new Set(), stale: new Set(), withdrawn: new Set() }; acc.set(t.uid, a); }
      if (withdrawn) {
        a.withdrawn.add(r.key);
      } else {
        a.active.add(r.key);
        if (ctx.latestByUid.get(t.uid)?.key === k) a.cur.add(r.key); else a.stale.add(r.key);
      }
    }
  }
  return [...acc.values()].map((a) => ({
    uid: a.uid, latest: ctx.latestByUid.get(a.uid), activeCitations: a.active.size,
    currentVersionCitations: a.cur.size, staleInvolvedCitations: a.stale.size, withdrawnCitations: a.withdrawn.size,
  })).sort((a, b) => b.activeCitations - a.activeCitations || b.staleInvolvedCitations - a.staleInvolvedCitations || (b.latest?.created ?? "").localeCompare(a.latest?.created ?? ""));
}

export type BoardFilter =
  | { kind: "all" }
  | { kind: "lane"; lane: JudgmentLane }
  | { kind: "state"; state: string }
  | { kind: "flag"; flag: JudgmentFlagKey }
  | { kind: "matrix"; state: string; flag: JudgmentFlagKey }
  | { kind: "age"; bucket: string }
  | { kind: "exp"; uid: string; mode?: "any" | "current" | "stale" }
  | { kind: "jref"; uid: string };

export const boardFilterKey = (f: BoardFilter): string => JSON.stringify(f);

export function matchBoardFilter(p: JudgmentProfile, f: BoardFilter, now: number): boolean {
  switch (f.kind) {
    case "all": return true;
    case "lane": return p.lane === f.lane;
    case "state": return p.state === f.state;
    case "flag": return judgmentHasFlag(p, f.flag);
    case "matrix": return p.state === f.state && judgmentHasFlag(p, f.flag);
    case "age": return ageBucketOf(p.record.created, now) === f.bucket && p.state !== "已撤回";
    case "exp":
      if (p.state === "已撤回" || !p.citedExpUids.has(f.uid)) return false;
      if (f.mode === "current") return [...p.links].some((l) => l.role === "experience" && l.target?.uid === f.uid && !l.stale);
      if (f.mode === "stale") return [...p.links].some((l) => l.role === "experience" && l.target?.uid === f.uid && l.stale);
      return true;
    case "jref":
      return p.links.some((l) => l.role === "judgment" && l.target?.uid === f.uid);
  }
}



