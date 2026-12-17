import type { Lesson, Values } from "./Attempt.js";
import type { Api12, Api2004 } from "./Runtime.js";
import { model, seconds, type Context } from "./DataModel.js";
import { evaluate, type Result } from "./Grading.js";

export interface LegacyApi extends Api12 {
  LMSGetErrorString: (code: string) => string;
  LMSGetDiagnostic: (code: string) => string;
}
export interface ModernApi extends Api2004 {
  GetErrorString: (code: string) => string;
  GetDiagnostic: (code: string) => string;
}
export type Event =
  | { readonly _tag: "SessionInitialized" | "SessionTerminated" | "CommitRequested" }
  | {
      readonly _tag: "RuntimeError";
      readonly operation: string;
      readonly code: string;
      readonly message: string;
    }
  | {
      readonly _tag:
        | "ValueChanged"
        | "InteractionRecorded"
        | "ObjectiveChanged"
        | "BookmarkChanged"
        | "SuspendDataChanged";
      readonly key: string;
      readonly value: string;
    }
  | { readonly _tag: "ScoreChanged"; readonly score: Result["score"] }
  | { readonly _tag: "ProgressChanged"; readonly progress: number }
  | { readonly _tag: "SuccessChanged"; readonly success: Result["success"] }
  | { readonly _tag: "CompletionChanged"; readonly completion: Result["completion"] }
  | { readonly _tag: "NavigationRequested"; readonly request: string };
const common: Record<string, string> = {
  "0": "No error",
  "101": "General exception",
  "201": "Invalid argument",
  "401": "Undefined data model element",
};
const old: Record<string, string> = {
  ...common,
  "202": "Element cannot have children",
  "203": "Element not an array",
  "301": "Not initialized",
  "401": "Not implemented",
  "402": "Invalid set value, element is a keyword",
  "403": "Element is read only",
  "404": "Element is write only",
  "405": "Incorrect data type",
};
const modern: Record<string, string> = {
  ...common,
  "103": "Already initialized",
  "104": "Content instance terminated",
  "112": "Termination before initialization",
  "113": "Termination after termination",
  "122": "Retrieve before initialization",
  "123": "Retrieve after termination",
  "132": "Store before initialization",
  "133": "Store after termination",
  "142": "Commit before initialization",
  "143": "Commit after termination",
  "301": "General get failure",
  "351": "General set failure",
  "391": "General commit failure",
  "402": "Unimplemented data model element",
  "403": "Data model element value not initialized",
  "404": "Data model element is read only",
  "405": "Data model element is write only",
  "406": "Data model element type mismatch",
  "407": "Data model element value out of range",
  "408": "Data model dependency not established",
};
export interface Options extends Omit<Context, "entry" | "totalSeconds"> {
  readonly itemId: string;
  readonly objectives?: readonly string[];
  readonly restored?: Lesson | undefined;
  readonly emit: (event: Event) => void;
}

export function make(options: Options) {
  const { legacy, policy, restored, emit, itemId } = options;
  const errors = legacy ? old : modern;
  const { resolve, base } = model({
    ...options,
    totalSeconds: restored?.totalSeconds ?? 0,
    entry: !restored ? "ab-initio" : restored.resume ? "resume" : "",
  });
  const values: Record<string, string> = Object.assign(Object.create(null), restored?.values);
  options.objectives?.forEach((id, index) => {
    values["cmi.objectives." + index + ".id"] = id;
  });
  delete values[base + ".session_time"];
  delete values[base + ".exit"];
  delete values["adl.nav.request"];
  const statusKey = base + (legacy ? ".lesson_status" : ".completion_status");
  values[statusKey] ??= legacy ? "not attempted" : "unknown";
  let state: "ready" | "active" | "ended" = "ready";
  let last = "0";
  let diagnostic = "";
  let result = evaluate(values, legacy, policy);
  const getErrorString = (code: string) =>
    Object.hasOwn(errors, code) ? errors[code]! : "Unknown error";
  const getDiagnostic = (code: string) =>
    !code || code === last ? diagnostic : getErrorString(code);
  function fail(operation: string, n: number, key?: string) {
    last = String(n);
    diagnostic = getErrorString(last) + (key ? " (" + key + ")" : "");
    emit({ _tag: "RuntimeError", operation, code: last, message: diagnostic });
    return operation === "GetValue" ? "" : "false";
  }
  function ok(value = "true") {
    last = "0";
    diagnostic = "";
    return value;
  }
  function invalidState(operation: string, code: number) {
    return fail(operation, legacy ? 301 : code + (state === "ended" ? 1 : 0));
  }
  function initialize(arg: string) {
    if (arg !== "") return fail("Initialize", 201);
    if (state !== "ready") return fail("Initialize", legacy ? 101 : state === "active" ? 103 : 104);
    state = "active";
    ok();
    emit({ _tag: "SessionInitialized" });
    return "true";
  }
  function get(key: string) {
    if (state !== "active") return invalidState("GetValue", 122);
    if (typeof key !== "string" || !key) return fail("GetValue", 201);
    const field = resolve(key, values);
    if (typeof field === "number") {
      const code =
        legacy && key.endsWith("._children")
          ? 202
          : legacy && key.endsWith("._count")
            ? 203
            : field === 351
              ? 301
              : field;
      return fail("GetValue", code, key);
    }
    if (field.mode === "wo") return fail("GetValue", legacy ? 404 : 405, key);
    if (key === "cmi.success_status") return ok(result.success);
    if (key === "cmi.completion_status") return ok(result.completion);
    if (key === "cmi.core.lesson_status" && result.success !== "unknown") return ok(result.success);
    const value = field.mode === "ro" ? field.initial : (values[key] ?? field.initial);
    if (value === undefined && !legacy) return fail("GetValue", 403, key);
    return ok(value ?? "");
  }
  function set(key: string, input: string) {
    if (state !== "active") return invalidState("SetValue", 132);
    if (typeof key !== "string" || !key || !["string", "number", "boolean"].includes(typeof input))
      return fail("SetValue", 201);
    const field = resolve(key, values);
    if (typeof field === "number") return fail("SetValue", field, key);
    if (field.mode === "ro")
      return fail("SetValue", legacy ? (/\._(count|children)$/.test(key) ? 402 : 403) : 404, key);
    const value = String(input);
    const invalid = field.validate?.(value);
    if (invalid) return fail("SetValue", legacy ? 405 : invalid === "range" ? 407 : 406, key);
    if (/^cmi\.objectives\.\d+\.id$/.test(key)) {
      const collection = key.split(".")[1];
      for (const other in values)
        if (
          other !== key &&
          other.startsWith("cmi." + collection + ".") &&
          other.split(".").length === 4 &&
          other.endsWith(".id") &&
          values[other] === value
        )
          return fail("SetValue", legacy ? 201 : 351, key);
    }
    const previous = result;
    const changed = values[key] !== value;
    values[key] = value;
    result = evaluate(values, legacy, policy);
    ok();
    emit({ _tag: "ValueChanged", key, value });
    if (changed && key.startsWith(base + ".score."))
      emit({ _tag: "ScoreChanged", score: { ...result.score } });
    if (result.completion !== previous.completion)
      emit({ _tag: "CompletionChanged", completion: result.completion });
    if (result.success !== previous.success)
      emit({ _tag: "SuccessChanged", success: result.success });
    if (result.progress !== undefined && result.progress !== previous.progress)
      emit({ _tag: "ProgressChanged", progress: result.progress });
    if (key.startsWith("cmi.interactions.")) emit({ _tag: "InteractionRecorded", key, value });
    if (key.startsWith("cmi.objectives.")) emit({ _tag: "ObjectiveChanged", key, value });
    if (key === "cmi.location" || key === "cmi.core.lesson_location")
      emit({ _tag: "BookmarkChanged", key, value });
    if (key === "cmi.suspend_data") emit({ _tag: "SuspendDataChanged", key, value });
    return "true";
  }
  function commit(arg: string) {
    if (state !== "active") return invalidState("Commit", 142);
    if (arg !== "") return fail("Commit", 201);
    ok();
    emit({ _tag: "CommitRequested" });
    return "true";
  }
  function terminate(arg: string) {
    if (state !== "active") return invalidState("Terminate", 112);
    if (arg !== "") return fail("Terminate", 201);
    state = "ended";
    ok();
    emit({ _tag: "SessionTerminated" });
    const request = values["adl.nav.request"];
    if (request && request !== "_none_") emit({ _tag: "NavigationRequested", request });
    return "true";
  }
  const snapshot = (): Lesson => {
    const session = values[base + ".session_time"];
    const totalSeconds = (restored?.totalSeconds ?? 0) + (session ? seconds(session, legacy) : 0);
    const data: Values = { ...values };
    return {
      itemId,
      values: data,
      totalSeconds,
      resume: state === "active" || values[base + ".exit"] === "suspend",
      result: { ...result, score: { ...result.score } },
    };
  };
  const getLastError = () => last;
  const api: LegacyApi | ModernApi = legacy
    ? {
        LMSInitialize: initialize,
        LMSGetValue: get,
        LMSSetValue: set,
        LMSCommit: commit,
        LMSFinish: terminate,
        LMSGetLastError: getLastError,
        LMSGetErrorString: getErrorString,
        LMSGetDiagnostic: getDiagnostic,
      }
    : {
        Initialize: initialize,
        GetValue: get,
        SetValue: set,
        Commit: commit,
        Terminate: terminate,
        GetLastError: getLastError,
        GetErrorString: getErrorString,
        GetDiagnostic: getDiagnostic,
      };
  return {
    api,
    snapshot,
    get state() {
      return state;
    },
    suspend() {
      if (state === "active") {
        values[base + ".exit"] = "suspend";
        terminate("");
      }
    },
  };
}
export type Host = ReturnType<typeof make>;
