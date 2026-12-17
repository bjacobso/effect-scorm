import { Schema } from "effect";
export const LessonStatus = Schema.Literals([
  "passed",
  "completed",
  "failed",
  "incomplete",
  "browsed",
  "not attempted",
]);
export const CompletionStatus = Schema.Literals([
  "completed",
  "incomplete",
  "not attempted",
  "unknown",
]);
export const SuccessStatus = Schema.Literals(["passed", "failed", "unknown"]);
export const Progress = Schema.NumberFromString.check(Schema.isBetween({ minimum: 0, maximum: 1 }));
export const ScaledScore = Schema.NumberFromString.check(
  Schema.isBetween({ minimum: -1, maximum: 1 }),
);

export const legacy = {
  "cmi.core.lesson_location": Schema.String,
  "cmi.core.lesson_status": LessonStatus,
  "cmi.core.score.raw": Schema.NumberFromString,
  "cmi.suspend_data": Schema.String,
};
export const modern = {
  "cmi.location": Schema.String,
  "cmi.completion_status": CompletionStatus,
  "cmi.success_status": SuccessStatus,
  "cmi.progress_measure": Progress,
  "cmi.score.scaled": ScaledScore,
  "cmi.score.raw": Schema.NumberFromString,
  "cmi.suspend_data": Schema.String,
};
