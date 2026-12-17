import { Effect } from "effect";
import * as Grading from "./Grading.js";
import * as Runtime from "./Runtime.js";
import type { Version } from "./Version.js";

export interface Choice {
  readonly id: string;
  readonly prompt: string;
  readonly options: readonly { readonly id: string; readonly label: string }[];
  readonly correct: string | readonly string[];
  readonly weight?: number;
}
export interface Quiz {
  readonly questions: readonly Choice[];
  readonly passingScore?: number;
}
export type Answers = Readonly<Record<string, string | readonly string[]>>;
export const grade = (quiz: Quiz, answers: Answers) =>
  Effect.gen(function* () {
    for (const q of quiz.questions) {
      const ids = new Set(q.options.map((o) => o.id));
      const allowed = (a: string | readonly string[]) =>
        typeof a === "string"
          ? ids.has(a)
          : new Set(a).size === a.length && a.every((v) => ids.has(v));
      if (
        !q.prompt.trim() ||
        ids.size !== q.options.length ||
        ids.size < 2 ||
        q.options.some((o) => !/^[\w.-]+$/.test(o.id)) ||
        !allowed(q.correct) ||
        (Object.hasOwn(answers, q.id) && !allowed(answers[q.id]!))
      )
        return yield* new Grading.GradingError({ message: "Invalid choice or question: " + q.id });
    }
    return yield* Grading.grade(quiz.questions, answers, quiz.passingScore);
  });

/** Report a quiz to an initialized runtime and request persistence. */
export const submit = (version: Version, quiz: Quiz, answers: Answers) =>
  Effect.gen(function* () {
    const result = yield* grade(quiz, answers);
    const legacy = version === "1.2";
    const set = Runtime.setValue;
    const start = Number(yield* Runtime.getValue("cmi.interactions._count"));
    if (!Number.isSafeInteger(start) || start < 0)
      return yield* new Grading.GradingError({ message: "Invalid interaction count" });
    const separator = legacy ? "," : "[,]";
    for (const [i, a] of result.interactions.entries()) {
      const key = "cmi.interactions." + (start + i) + ".";
      const correct = quiz.questions[i]!.correct;
      yield* set(key + "id", a.id);
      yield* set(key + "type", "choice");
      yield* set(key + "weighting", String(a.weight));
      yield* set(
        key + "correct_responses.0.pattern",
        typeof correct === "string" ? correct : correct.join(separator),
      );
      if (a.response.length)
        yield* set(
          key + (legacy ? "student_response" : "learner_response"),
          a.response.join(separator),
        );
      yield* set(key + "result", a.correct ? "correct" : legacy ? "wrong" : "incorrect");
    }
    const scaled = result.score.scaled!;
    const prefix = legacy ? "cmi.core.score." : "cmi.score.";
    yield* set(prefix + "min", "0");
    yield* set(prefix + "max", "100");
    yield* set(prefix + "raw", String(Number((scaled * 100).toFixed(7))));
    if (legacy) yield* set("cmi.core.lesson_status", result.success);
    else {
      yield* set(prefix + "scaled", String(Number(scaled.toFixed(7))));
      yield* set("cmi.progress_measure", "1");
      yield* set("cmi.completion_status", "completed");
      yield* set("cmi.success_status", result.success);
    }
    yield* Runtime.commit;
    return result;
  });
