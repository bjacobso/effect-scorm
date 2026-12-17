import type { Learner, Values } from "./Attempt.js";
import type { Policy } from "./Grading.js";

export const seconds = (value: string, legacy: boolean): number => {
  if (legacy) {
    const m = /^(\d{2,}):([0-5]\d):([0-5]\d(?:\.\d{1,2})?)$/.exec(value);
    return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : NaN;
  }
  const m =
    /^P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d{1,2})?)S)?)?$/.exec(
      value,
    );
  if (!m || value === "P" || value.endsWith("T")) return NaN;
  return [31557600, 2629800, 86400, 3600, 60, 1].reduce(
    (s, f, i) => s + f * Number(m[i + 1] ?? 0),
    0,
  );
};
export function duration(value: number, legacy: boolean) {
  const centis = Math.round(value * 100);
  if (!legacy) return "PT" + centis / 100 + "S";
  const pad = (n: number, length = 2) => String(n).padStart(length, "0");
  return (
    pad(Math.floor(centis / 360000), 4) +
    ":" +
    pad(Math.floor(centis / 6000) % 60) +
    ":" +
    pad(Math.floor(centis / 100) % 60) +
    "." +
    pad(centis % 100)
  );
}

type Validate = (v: string) => "type" | "range" | undefined;
interface Field {
  readonly mode: "ro" | "rw" | "wo";
  readonly initial?: string | undefined;
  readonly validate?: Validate | undefined;
}
const ro = (initial?: string): Field => ({ mode: "ro", initial });
const rw = (initial?: string, validate?: Validate): Field => ({ mode: "rw", initial, validate });
const wo = (validate?: Validate): Field => ({ mode: "wo", validate });
const one =
  (...allowed: string[]): Validate =>
  (v) =>
    allowed.includes(v) ? undefined : "type";
const decimal =
  (min = -Infinity, max = Infinity): Validate =>
  (v) =>
    !/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(v) || !Number.isFinite(Number(v))
      ? "type"
      : Number(v) < min || Number(v) > max
        ? "range"
        : undefined;
const nonempty: Validate = (v) => (v.trim() ? undefined : "type");
const lessonStatus = one("passed", "failed", "completed", "incomplete", "browsed", "not attempted");
const completion = one("completed", "incomplete", "not attempted", "unknown");
const success = one("passed", "failed", "unknown");
const time =
  (legacy: boolean): Validate =>
  (v) =>
    Number.isFinite(seconds(v, legacy)) ? undefined : "type";
const timestamp: Validate = (v) =>
  /^\d{4}(-\d\d(-\d\d(T\d\d(:\d\d(:\d\d(\.\d+)?)?)?(Z|[+-]\d\d:\d\d)?)?)?)?$/.test(v) &&
  Number.isFinite(Date.parse(v))
    ? undefined
    : "type";

export interface Context {
  readonly learner: Learner;
  readonly legacy: boolean;
  readonly policy: Policy;
  readonly entry: string;
  readonly totalSeconds: number;
  readonly launchData?: string;
  readonly comments?: readonly string[];
  readonly maxTimeAllowed?: string;
  readonly timeLimitAction?: string;
  readonly previous?: boolean;
  readonly next?: boolean;
}

export function model(ctx: Context) {
  const { legacy, policy, learner } = ctx;
  const score: Record<string, Field> = {
    _children: ro(legacy ? "raw,min,max" : "scaled,raw,min,max"),
    raw: rw(undefined, legacy ? decimal(0, 100) : decimal()),
    min: rw(undefined, decimal()),
    max: rw(undefined, decimal()),
  };
  if (!legacy) score.scaled = rw(undefined, decimal(-1, 1));
  const fields = new Map<string, Field>();
  function group(path: string, children: Record<string, Field>) {
    fields.set(path + "._children", ro(Object.keys(children).join(",")));
    for (const [k, f] of Object.entries(children)) fields.set(path + "." + k, f);
  }
  const base = legacy ? "cmi.core" : "cmi";
  const info = legacy ? "cmi.student_data" : "cmi";
  const pref = legacy ? "cmi.student_preference" : "cmi.learner_preference";
  const identity = legacy ? "student" : "learner";
  fields.set(base + "." + identity + "_id", ro(learner.id));
  fields.set(base + "." + identity + "_name", ro(learner.name));
  fields.set(base + ".entry", ro(ctx.entry));
  fields.set(base + ".credit", ro("credit"));
  fields.set(base + ".total_time", ro(duration(ctx.totalSeconds, legacy)));
  fields.set(base + ".session_time", wo(time(legacy)));
  fields.set(
    base + ".exit",
    wo(
      legacy
        ? one("", "time-out", "suspend", "logout")
        : one("", "time-out", "suspend", "logout", "normal"),
    ),
  );
  fields.set(base + (legacy ? ".lesson_mode" : ".mode"), ro("normal"));
  fields.set(base + (legacy ? ".lesson_location" : ".location"), rw(""));
  fields.set("cmi.launch_data", ro(ctx.launchData ?? ""));
  fields.set("cmi.suspend_data", rw(""));
  fields.set(info + ".max_time_allowed", ro(ctx.maxTimeAllowed));
  fields.set(info + ".time_limit_action", ro(ctx.timeLimitAction ?? "continue,no message"));
  for (const [k, f] of Object.entries(score)) fields.set(base + ".score." + k, f);
  if (legacy) {
    fields.set(
      base + "._children",
      ro(
        "student_id,student_name,lesson_location,credit,lesson_status,entry,score,total_time,lesson_mode,exit,session_time",
      ),
    );
    fields.set(info + "._children", ro("mastery_score,max_time_allowed,time_limit_action"));
    fields.set(base + ".lesson_status", rw("not attempted", lessonStatus));
    fields.set(info + ".mastery_score", ro(policy.masteryScore?.toString()));
    fields.set("cmi.comments", rw(""));
    fields.set("cmi.comments_from_lms", ro(ctx.comments?.join("\n") ?? ""));
    group(pref, {
      audio: rw("0", decimal(-1, 100)),
      language: rw(""),
      speed: rw("0", decimal(-100, 100)),
      text: rw("0", one("-1", "0", "1")),
    });
  } else {
    fields.set("cmi._version", ro("1.0"));
    fields.set("cmi.completion_status", rw("unknown", completion));
    fields.set("cmi.success_status", rw("unknown", success));
    fields.set("cmi.progress_measure", rw(undefined, decimal(0, 1)));
    fields.set("cmi.scaled_passing_score", ro(policy.passingScore?.toString()));
    fields.set("cmi.completion_threshold", ro(policy.completionThreshold?.toString()));
    fields.set(
      "adl.nav.request",
      rw("_none_", (v) =>
        /^((continue|previous|choice|exit|exitAll|abandon|abandonAll|suspendAll|_none_)|\{target=[^}]+\}(choice|jump))$/.test(
          v,
        )
          ? undefined
          : "type",
      ),
    );
    fields.set("adl.nav.request_valid.continue", ro(String(ctx.next ?? false)));
    fields.set("adl.nav.request_valid.previous", ro(String(ctx.previous ?? false)));
    group(pref, {
      audio_level: rw("1", decimal(0)),
      language: rw(""),
      delivery_speed: rw("1", decimal(0)),
      audio_captioning: rw("0", one("-1", "0", "1")),
    });
    fields.set("cmi.comments_from_lms._count", ro(String(ctx.comments?.length ?? 0)));
    fields.set("cmi.comments_from_lms._children", ro("comment,location,timestamp"));
    ctx.comments?.forEach((value, i) =>
      fields.set("cmi.comments_from_lms." + i + ".comment", ro(value)),
    );
  }
  const objectives: Record<string, Field> = { id: rw(undefined, nonempty) };
  for (const [key, f] of Object.entries(score)) objectives["score." + key] = f;
  if (legacy) objectives.status = rw(undefined, lessonStatus);
  else
    Object.assign(objectives, {
      success_status: rw("unknown", success),
      completion_status: rw("unknown", completion),
      progress_measure: rw(undefined, decimal(0, 1)),
      description: rw(),
    });
  const interaction = (check?: Validate) => (legacy ? wo(check) : rw(undefined, check));
  const types = [
    "true-false",
    "choice",
    "fill-in",
    "matching",
    "performance",
    "sequencing",
    "likert",
    "numeric",
    ...(legacy ? [] : ["long-fill-in", "other"]),
  ];
  const interactions: Record<string, Field> = {
    id: interaction(nonempty),
    type: interaction(one(...types)),
    weighting: interaction(decimal()),
    latency: interaction(time(legacy)),
    result: interaction((v) =>
      ["correct", legacy ? "wrong" : "incorrect", "unanticipated", "neutral"].includes(v)
        ? undefined
        : decimal()(v),
    ),
    [legacy ? "student_response" : "learner_response"]: interaction(),
    [legacy ? "time" : "timestamp"]: interaction(legacy ? time(true) : timestamp),
  };
  if (!legacy) interactions.description = rw();
  const collections = new Map([
    ["objectives", objectives],
    ["interactions", interactions],
  ]);
  if (!legacy)
    collections.set("comments_from_learner", {
      comment: rw(),
      location: rw(),
      timestamp: rw(undefined, timestamp),
    });
  for (const [name, children] of collections) {
    const names = new Set(Object.keys(children).map((k) => k.split(".")[0]));
    if (name === "interactions") {
      names.add("correct_responses");
      names.add("objectives");
    }
    fields.set("cmi." + name + "._children", ro([...names].join(",")));
  }
  // Count distinct rows by their required first field. A gap is never a valid append.
  function count(prefix: string, values: Values) {
    let i = 0;
    const key = prefix.endsWith(".correct_responses")
      ? "pattern"
      : prefix.endsWith(".comments_from_learner")
        ? "comment"
        : "id";
    while (i < 10000 && Object.hasOwn(values, prefix + "." + i + "." + key)) i++;
    return i;
  }
  function resolve(key: string, values: Values): Field | number {
    const simple = fields.get(key);
    if (simple) return simple;
    const match = /^cmi\.(\w+)\.(_count|0|[1-9]\d*)(?:\.(.+))?$/.exec(key);
    if (!match) return 401;
    const name = match[1]!,
      index = match[2]!,
      part = match[3] ?? "";
    const collection = collections.get(name);
    if (!collection) return 401;
    const prefix = "cmi." + name;
    const size = count(prefix, values);
    if (index === "_count") return part ? 401 : ro(String(size));
    if (Number(index) > size || Number(index) >= 10000) return legacy ? 201 : 351;
    const row = prefix + "." + index + ".";
    const first = name === "comments_from_learner" ? "comment" : "id";
    if (part !== first && !Object.hasOwn(values, row + first)) return legacy ? 201 : 408;
    if (name === "interactions") {
      const nested =
        /^(objectives|correct_responses)\.(_count|0|[1-9]\d*)(?:\.(id|pattern))?$/.exec(part);
      if (nested) {
        const pattern = nested[1] === "correct_responses";
        const n = count(row + nested[1], values);
        if (nested[2] === "_count") return nested[3] ? 401 : ro(String(n));
        if (Number(nested[2]) > n || Number(nested[2]) >= 10000) return legacy ? 201 : 351;
        if (pattern && !values[row + "type"]) return legacy ? 201 : 408;
        if (nested[3] === (pattern ? "pattern" : "id")) return interaction(nonempty);
      }
      if ((part === "learner_response" || part === "student_response") && !values[row + "type"])
        return legacy ? 201 : 408;
    }
    if (!Object.hasOwn(collection, part)) return 401;
    return collection[part]!;
  }
  return { resolve, base };
}
