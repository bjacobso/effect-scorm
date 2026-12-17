import { Data, Effect, Schema } from "effect";
import { CompletionStatus, SuccessStatus } from "./Cmi.js";

export const Score = Schema.Struct({
  raw: Schema.optionalKey(Schema.Finite),
  min: Schema.optionalKey(Schema.Finite),
  max: Schema.optionalKey(Schema.Finite),
  scaled: Schema.optionalKey(Schema.Finite.check(Schema.isBetween({ minimum: -1, maximum: 1 }))),
});
export type Score = typeof Score.Type;
export const Result = Schema.Struct({
  score: Score,
  completion: CompletionStatus,
  success: SuccessStatus,
  progress: Schema.optionalKey(Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))),
});
export type Result = typeof Result.Type;
export interface Policy {
  /** SCORM 1.2 uses the raw scale. */
  readonly masteryScore?: number;
  /** SCORM 2004 uses the normalized scale. */
  readonly passingScore?: number;
  readonly completionThreshold?: number;
}

export class GradingError extends Data.TaggedError("GradingError")<{ readonly message: string }> {}
export function validPolicy(p: Policy) {
  return [
    [p.masteryScore, 0, 100],
    [p.passingScore, -1, 1],
    [p.completionThreshold, 0, 1],
  ].every(([n, min, max]) => n === undefined || (Number.isFinite(n) && n >= min! && n <= max!));
}
export function evaluate(
  values: Readonly<Record<string, string>>,
  legacy: boolean,
  policy: Policy = {},
): Result {
  const prefix = legacy ? "cmi.core.score." : "cmi.score.";
  const score: { raw?: number; min?: number; max?: number; scaled?: number } = {};
  for (const key of ["raw", "min", "max", "scaled"] as const) {
    const value = values[prefix + key];
    if (value !== undefined && value !== "") score[key] = Number(value);
  }
  const status = values["cmi.core.lesson_status"];
  let completion: Result["completion"] = legacy
    ? status === "not attempted"
      ? "not attempted"
      : status === "incomplete"
        ? "incomplete"
        : status === "browsed"
          ? "unknown"
          : "completed"
    : ((values["cmi.completion_status"] as Result["completion"]) ?? "unknown");
  let success: Result["success"] = legacy
    ? status === "passed" || status === "failed"
      ? status
      : "unknown"
    : ((values["cmi.success_status"] as Result["success"]) ?? "unknown");
  const progress = values["cmi.progress_measure"];
  if (progress !== undefined && policy.completionThreshold !== undefined)
    completion = Number(progress) >= policy.completionThreshold ? "completed" : "incomplete";
  const actual = legacy ? score.raw : score.scaled;
  const threshold = legacy ? policy.masteryScore : policy.passingScore;
  if (actual !== undefined && threshold !== undefined) {
    success = actual >= threshold ? "passed" : "failed";
    if (legacy) completion = "completed";
  }
  if (legacy && score.raw !== undefined) {
    const min = score.min ?? 0,
      max = score.max ?? 100;
    if (max > min && score.raw >= min && score.raw <= max)
      score.scaled = (score.raw - min) / (max - min);
  }
  return {
    score,
    completion,
    success,
    ...(progress !== undefined && { progress: Number(progress) }),
  };
}

export interface Requirement {
  readonly requireCompletion?: boolean;
  readonly requireSuccess?: boolean;
  readonly minimumScore?: number;
}
export const meets = (result: Result, policy: Requirement) =>
  (!policy.requireCompletion || result.completion === "completed") &&
  (!policy.requireSuccess || result.success === "passed") &&
  (policy.minimumScore === undefined ||
    (result.score.scaled !== undefined && result.score.scaled >= policy.minimumScore));

/** Weighted, exact-match assessment. Arrays represent unordered multiple selections. */
export interface Question {
  readonly id: string;
  readonly correct: string | readonly string[];
  readonly weight?: number;
}
const choices = (value: string | readonly string[]) =>
  typeof value === "string" ? [value] : value;
export const grade = (
  questions: readonly Question[],
  answers: Readonly<Record<string, string | readonly string[]>>,
  passingScore = 0.8,
) =>
  Effect.gen(function* () {
    if (!questions.length || !Number.isFinite(passingScore) || passingScore < 0 || passingScore > 1)
      return yield* new GradingError({
        message: "Expected questions and a passing score from 0 to 1",
      });
    const ids = new Set<string>();
    let earned = 0,
      total = 0;
    const interactions = [];
    for (const q of questions) {
      const weight = q.weight ?? 1;
      const expected = choices(q.correct);
      if (
        !q.id.trim() ||
        ids.has(q.id) ||
        !Number.isFinite(weight) ||
        weight <= 0 ||
        !expected.length ||
        new Set(expected).size !== expected.length
      )
        return yield* new GradingError({ message: "Invalid question: " + q.id });
      ids.add(q.id);
      const response = Object.hasOwn(answers, q.id) ? choices(answers[q.id]!) : [];
      const correct =
        response.length === expected.length && expected.every((x) => response.includes(x));
      total += weight;
      if (correct) earned += weight;
      interactions.push({ id: q.id, response, correct, weight });
    }
    if (!Number.isFinite(total))
      return yield* new GradingError({ message: "Total weight exceeds numeric range" });
    const scaled = earned / total;
    const result: Result = {
      score: { raw: earned, min: 0, max: total, scaled },
      progress: 1,
      completion: "completed",
      success: scaled >= passingScore ? "passed" : "failed",
    };
    return { ...result, interactions };
  });
