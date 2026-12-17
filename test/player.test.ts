import { Effect, Stream } from "effect";
import { expect, it } from "vitest";
import {
  Asset,
  AttemptStore,
  Browser,
  Course,
  Grading,
  Player,
  Quiz,
  Runtime,
  Scorm,
  Sco,
} from "../src/index.js";

const run = Effect.runPromise;
const learner = { id: "alice", name: "Alice" };
const build = (version: "1.2" | "2004.3" | "2004.4" = "2004.4") =>
  Course.make({
    identifier: "course",
    title: "Example",
    version,
    items: ["a", "b"].map((identifier) =>
      Sco.make({
        identifier,
        title: identifier,
        launch: identifier + ".html",
        assets: [Asset.text(identifier + ".html", "hello")],
        launchData: "example",
        ...(version === "1.2"
          ? { grading: { masteryScore: 80 } }
          : {
              grading: { passingScore: 0.8, completionThreshold: 0.75 },
              primaryObjective: "main",
              objectives: ["other"],
            }),
      }),
    ),
  });
const options = { course: build(), learner };
function modern(p: Player.Player) {
  const api = p.api!;
  if (!("Initialize" in api)) throw Error("Expected 2004");
  return api;
}
it.each(["2004.3", "2004.4"] as const)(
  "roundtrips %s objectives, thresholds and launch data",
  async (version) => {
    const course = await run(Scorm.open(await run(Scorm.encode(build(version)))));
    const player = await run(Player.make({ course, learner, comments: ["Hi"] }));
    const api = modern(player);
    expect(api.Initialize("")).toBe("true");
    expect(api.GetValue("cmi.launch_data")).toBe("example");
    expect(api.GetValue("cmi.objectives._count")).toBe("2");
    expect(api.GetValue("cmi.objectives.1.id")).toBe("other");
    expect(api.GetValue("cmi.comments_from_lms.0.comment")).toBe("Hi");
    expect(api.GetValue("cmi.scaled_passing_score")).toBe("0.8");
    expect(api.GetValue("cmi.completion_threshold")).toBe("0.75");
    api.SetValue("cmi.success_status", "passed");
    api.SetValue("cmi.score.scaled", "0.7");
    api.SetValue("cmi.progress_measure", "0.75");
    expect(api.GetValue("cmi.success_status")).toBe("failed");
    expect(await run(player.lesson)).toMatchObject({
      completion: "completed",
      success: "failed",
      score: { scaled: 0.7 },
    });
    await run(player.close);
  },
);
it("reports synchronous errors without mutating invalid fields", async () => {
  const p = await run(Player.make(options)),
    api = modern(p);
  expect(api.GetValue("cmi.location")).toBe("");
  expect(api.GetLastError()).toBe("122");
  api.Initialize("");
  expect(api.Initialize("")).toBe("false");
  expect(api.GetLastError()).toBe("103");
  for (const [key, value, code] of [
    ["cmi.score.scaled", "1.1", "407"],
    ["cmi.progress_measure", "nan", "406"],
    ["cmi.learner_id", "x", "404"],
    ["cmi.interactions.0.type", "choice", "408"],
    ["cmi.unknown", "a", "401"],
  ] as const) {
    expect(api.SetValue(key, value)).toBe("false");
    expect(api.GetLastError()).toBe(code);
    expect(api.GetDiagnostic("")).toContain(key);
  }
  expect(api.GetValue("cmi.exit")).toBe("");
  expect(api.GetLastError()).toBe("405");
  expect(api.GetValue("cmi.learner_id")).toBe("alice");
  expect(api.GetLastError()).toBe("0");
  expect(api.Terminate("")).toBe("true");
  expect(api.Commit("")).toBe("false");
  expect(api.GetLastError()).toBe("143");
  await run(p.close);
});
it("restores bookmarks and cumulative time while isolating attempts", async () => {
  const store = AttemptStore.makeMemory();
  const config = { ...options, store, journalLimit: 4 };
  const p = await run(Player.make(config)),
    api = modern(p);
  api.Initialize("");
  api.SetValue("cmi.location", "page2");
  api.SetValue("cmi.suspend_data", "state");
  api.SetValue("cmi.session_time", "PT1M2.5S");
  api.SetValue("cmi.exit", "suspend");
  api.Commit("");
  api.Terminate("");
  await run(p.close);
  const second = await run(Player.make(config)),
    b = modern(second);
  b.Initialize("");
  expect(b.GetValue("cmi.entry")).toBe("resume");
  expect(b.GetValue("cmi.total_time")).toBe("PT62.5S");
  expect(b.GetValue("cmi.location")).toBe("page2");
  expect(b.GetValue("cmi.suspend_data")).toBe("state");
  b.SetValue("cmi.session_time", "PT4S");
  expect((await run(second.lesson)).totalSeconds).toBe(66.5);
  await run(second.next);
  const snapshot = await run(second.snapshot);
  expect(snapshot.journal).toHaveLength(4);
  expect(snapshot.current).toBe("b");
  b.Commit("");
  expect(await run(second.snapshot)).toEqual(snapshot);
  await run(second.close);
  const retake = await run(Player.make({ ...config, attemptId: "2" }));
  expect((await run(retake.snapshot)).lessons).toHaveLength(0);
  expect(
    (
      await run(
        Effect.flip(
          Player.make({ ...config, attempt: snapshot, learner: { ...learner, id: "bob" } }),
        ),
      )
    )._tag,
  ).toBe("PlayerError");
  await run(retake.close);
});
it("emits typed events and retries asynchronous persistence failures", async () => {
  let failing = true;
  const memory = AttemptStore.makeMemory();
  const p = await run(
    Player.make({
      ...options,
      store: {
        ...memory,
        save: (a) =>
          failing
            ? Effect.fail(new AttemptStore.StoreError({ message: "offline" }))
            : memory.save(a),
      },
    }),
  );
  const events = run(p.events.pipe(Stream.take(5), Stream.runCollect));
  await new Promise((resolve) => setTimeout(resolve, 0));
  const api = modern(p);
  api.Initialize("");
  api.SetValue("cmi.location", "2");
  expect(api.Commit("")).toBe("true");
  expect((await run(Effect.flip(p.flush)))._tag).toBe("StoreError");
  expect((await events).map((e) => e._tag)).toEqual([
    "SessionInitialized",
    "ValueChanged",
    "BookmarkChanged",
    "CommitRequested",
    "SaveFailed",
  ]);
  failing = false;
  await run(p.save);
  expect(await run(memory.load(p.identity))).toEqual(await run(p.snapshot));
  await run(p.close);
});
const choices = [
  { id: "a", label: "One" },
  { id: "b", label: "Two" },
];
const quiz = {
  questions: [
    { id: "one", prompt: "Both", correct: ["a", "b"], options: choices, weight: 4 },
    { id: "two", prompt: "One", correct: "a", options: choices },
  ],
};
it.each(["1.2", "2004.4"] as const)(
  "reports weighted quiz results through the %s client",
  async (version) => {
    const course = await run(Scorm.open(await run(Scorm.encode(build(version)))));
    const player = await run(Player.make({ course, learner }));
    const api = player.api!;
    const result = await run(
      Runtime.session(
        Quiz.submit(course.manifest.version, quiz, { one: ["b", "a"], two: "b" }),
      ).pipe(Effect.provide(Runtime.layer(api))),
    );
    expect(result.score.raw).toBe(4);
    const lesson = await run(player.lesson);
    expect(lesson.score.raw).toBe(80);
    expect(
      Grading.meets(lesson, { requireCompletion: true, requireSuccess: true, minimumScore: 0.8 }),
    ).toBe(true);
    expect(lesson.interactions[1]?.result).toBe(version === "1.2" ? "wrong" : "incorrect");
    expect(lesson.interactions[0]?.["correct_responses.0.pattern"]).toBe(
      version === "1.2" ? "a,b" : "a[,]b",
    );
    expect((await run(Effect.flip(Quiz.grade(quiz, { one: ["a", "a"] }))))._tag).toBe(
      "GradingError",
    );
    await run(player.close);
  },
);
it("installs a scoped bridge, discovers the API and switches SCOs", async () => {
  const p = await run(Player.make(options));
  const target = {};
  const frame = { ownerDocument: { defaultView: target }, src: "" };
  await run(
    Effect.scoped(
      Effect.gen(function* () {
        const controls = yield* Browser.attach(p, frame, {
          urlFor: (href) => Effect.succeed(new URL(href, "https://courses.test/")),
        });
        expect(yield* Browser.discover({ opener: { parent: target } }, p.identity.version)).toBe(
          p.api,
        );
        expect(frame.src).toBe("https://courses.test/a.html");
        yield* controls.next;
        expect(frame.src).toBe("https://courses.test/b.html");
        yield* Effect.flip(controls.next);
        expect(p.index).toBe(1);
      }),
    ),
  );
  expect("API_1484_11" in target).toBe(false);
  expect(frame.src).toBe("about:blank");
  await run(p.close);
});

it("loads retake history and applies a 1.2 mastery score", async () => {
  const store = AttemptStore.makeMemory();
  const course = await run(Scorm.open(await run(Scorm.encode(build("1.2")))));
  const p = await run(Player.make({ course, learner, store }));
  const api = p.api!;
  if (!("LMSInitialize" in api)) throw Error("Expected SCORM 1.2");
  api.LMSInitialize("");
  expect(api.LMSGetValue("cmi.student_data.mastery_score")).toBe("80");
  api.LMSSetValue("cmi.core.score.raw", "79");
  expect(api.LMSGetValue("cmi.core.lesson_status")).toBe("failed");
  api.LMSSetValue("cmi.core.session_time", "0000:00:25.10");
  api.LMSFinish("");
  await run(p.close);
  const history = await run(
    AttemptStore.history([p.identity, { ...p.identity, attemptId: "2" }]).pipe(
      Effect.provide(AttemptStore.layer(store)),
    ),
  );
  expect(history).toHaveLength(1);
  expect(history[0]?.lessons[0]?.totalSeconds).toBe(25.1);
});
