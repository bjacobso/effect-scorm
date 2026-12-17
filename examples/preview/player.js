import { Effect, Stream, Scope, Exit } from "effect";
import { Browser, Player, AttemptStore } from "effect-scorm";

const $ = (selector) => document.querySelector(selector);
const file = $("input"),
  frame = $("iframe"),
  select = $("select"),
  log = $("ol");
const show = (message) => {
  $("output").textContent = String(message);
};
const run = Effect.runPromise;
let session,
  busy = false;
function refresh(player) {
  const lesson = Effect.runSync(player.lesson);
  const score = lesson.score;
  const values = {
    session: player.state,
    completion: lesson.completion,
    success: lesson.success,
    score:
      score.scaled !== undefined
        ? Math.round(score.scaled * 10000) / 100 + "%"
        : (score.raw ?? "—"),
    bookmark: lesson.location || "—",
    answers: lesson.interactions.length,
    time: lesson.totalSeconds + "s",
  };
  for (const [id, value] of Object.entries(values)) $("#" + id).textContent = value;
  $("progress").value = lesson.progress ?? (lesson.completion === "completed" ? 1 : 0);
  select.value = String(player.index);
  $("#prev").disabled = busy || player.index === 0;
  $("#next").disabled = busy || player.index === player.launches.length - 1;
}
async function action(fn) {
  if (busy) return;
  busy = true;
  file.disabled = true;
  for (const el of document.querySelectorAll("button,select")) el.disabled = true;
  try {
    await fn();
  } catch (error) {
    show(error);
  } finally {
    busy = false;
    file.disabled = false;
    if (session) {
      for (const el of document.querySelectorAll("button,select")) el.disabled = false;
      refresh(session.player);
    }
  }
}
function mountFile(input) {
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = ({ data }) =>
      data.error ? reject(Error(data.error)) : resolve(new URL(data.base));
    navigator.serviceWorker.controller.postMessage(input, [channel.port2]);
  });
}
async function start(input, retake) {
  show("Opening course…");
  const course = await run(Browser.openFile(input));
  const digest = await crypto.subtle.digest("SHA-256", await input.arrayBuffer());
  const courseId = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, "0")).join(
    "",
  );
  const number = Number(localStorage.getItem(courseId) ?? 1) + (retake ? 1 : 0);
  if (session) {
    await run(Scope.close(session.scope, Exit.void));
    await run(session.player.close);
    session = undefined;
  }
  const base = await mountFile(input);
  const mounted = await run(Browser.mount(course, base, { allowScripts: true }));
  const player = await run(
    Player.make({
      course,
      courseId,
      attemptId: String(number),
      learner: { id: "preview", name: "Preview Learner" },
    }).pipe(Effect.provide(AttemptStore.indexedDB(indexedDB))),
  );
  const scope = await run(Scope.make());
  select.replaceChildren(
    ...player.launches.map(({ item }, i) => new Option(item.title, String(i))),
  );
  log.replaceChildren();
  $("#attempt").textContent = number;
  localStorage.setItem(courseId, String(number));
  const events = player.events.pipe(
    Stream.runForEach((event) =>
      Effect.sync(() => {
        const row = document.createElement("li");
        row.textContent =
          event._tag +
          ("key" in event
            ? " · " + event.key
            : "code" in event
              ? " · " + event.code + " " + event.message
              : "");
        log.prepend(row);
        if (log.children.length > 100) log.lastElementChild.remove();
        if (event._tag === "Saved") show("Saved in this browser");
        if (event._tag === "SaveFailed") show("Save failed. Use Save to retry.");
        if (event._tag === "NavigationRequested" && session?.player === player) {
          const target =
            event.request === "continue"
              ? player.index + 1
              : event.request === "previous"
                ? player.index - 1
                : /^\{target=([^}]+)\}(choice|jump)$/.exec(event.request)?.[1];
          if (target !== undefined) void action(() => run(session.controls.navigate(target)));
        }
        refresh(player);
      }),
    ),
  );
  Effect.runFork(events);
  try {
    const controls = await run(Scope.provide(scope)(Browser.attach(player, frame, mounted)));
    session = { scope, controls, player, input };
    show(course.manifest.version + " · " + player.launches.length + " lessons");
  } catch (error) {
    await run(Scope.close(scope, Exit.void));
    await run(player.close);
    throw error;
  }
}
file.onchange = () => {
  const input = file.files[0];
  file.value = "";
  if (input) void action(() => start(input, false));
};
$("#retry").onclick = () => action(() => start(session.input, true));
$("#save").onclick = () => action(() => run(session.player.save));
$("#prev").onclick = () => action(() => run(session.controls.previous));
$("#next").onclick = () => action(() => run(session.controls.next));
select.onchange = () => action(() => run(session.controls.navigate(Number(select.value))));
$("#full").onclick = () => frame.requestFullscreen().catch(show);
document.addEventListener("visibilitychange", () => {
  if (document.hidden && session) run(session.player.save).catch(show);
});
try {
  await navigator.serviceWorker.register("/worker.js", { type: "module" });
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller)
    await new Promise((resolve) =>
      navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true }),
    );
  file.disabled = false;
  show("Ready for a trusted course");
} catch (error) {
  show(error);
}
