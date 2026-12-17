import { Schema } from "effect";
import { Version } from "./Version.js";
import { Result } from "./Grading.js";

export const Learner = Schema.Struct({ id: Schema.NonEmptyString, name: Schema.String });
export type Learner = typeof Learner.Type;
export const Identity = Schema.Struct({
  courseId: Schema.NonEmptyString,
  learnerId: Schema.NonEmptyString,
  attemptId: Schema.NonEmptyString,
  version: Version,
});
export type Identity = typeof Identity.Type;
export const key = (id: Identity) =>
  JSON.stringify([id.courseId, id.version, id.learnerId, id.attemptId]);
export const Values = Schema.Record(Schema.String, Schema.String);
export type Values = typeof Values.Type;
export const Lesson = Schema.Struct({
  itemId: Schema.String,
  values: Values,
  totalSeconds: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  resume: Schema.Boolean,
  result: Result,
});
export type Lesson = typeof Lesson.Type;
export const JournalEntry = Schema.Struct({
  sequence: Schema.Int,
  itemId: Schema.String,
  at: Schema.Finite,
  event: Schema.String,
  key: Schema.optionalKey(Schema.String),
  value: Schema.optionalKey(Schema.String),
});
export type JournalEntry = typeof JournalEntry.Type;
export const Attempt = Schema.Struct({
  identity: Identity,
  current: Schema.String,
  lessons: Schema.Array(Lesson),
  journal: Schema.Array(JournalEntry),
  revision: Schema.Int,
});
export type Attempt = typeof Attempt.Type;
export const empty = (identity: Identity, current: string): Attempt => ({
  identity,
  current,
  lessons: [],
  journal: [],
  revision: 0,
});

export function records(values: Values, collection: string) {
  const rows: Record<string, string>[] = [];
  const prefix = collection + ".";
  for (const [k, value] of Object.entries(values)) {
    if (!k.startsWith(prefix)) continue;
    const match = /^(\d+)\.(.+)$/.exec(k.slice(prefix.length));
    if (match && Number(match[1]) < 10000) {
      const row = (rows[Number(match[1])] ??= Object.create(null));
      row[match[2]!] = value;
    }
  }
  return rows;
}
export const details = (lesson: Lesson) => ({
  ...lesson.result,
  itemId: lesson.itemId,
  totalSeconds: lesson.totalSeconds,
  location: lesson.values["cmi.location"] ?? lesson.values["cmi.core.lesson_location"] ?? "",
  suspendData: lesson.values["cmi.suspend_data"] ?? "",
  interactions: records(lesson.values, "cmi.interactions"),
  objectives: records(lesson.values, "cmi.objectives"),
});
