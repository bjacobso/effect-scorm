import { Effect, Stream } from "effect";
import { Xml } from "effect/encoding";
import type { Original } from "./Course.js";
import { ManifestError } from "./Diagnostic.js";
import { serializeManifest, type Manifest } from "./Manifest.js";

// Replay the original XML events so comments, extension nodes and namespace bindings survive edits.
export const render = (manifest: Manifest, original?: Original) =>
  Effect.gen(function* () {
    if (!original) return new TextEncoder().encode(yield* serializeManifest(manifest));
    if (original.manifest === manifest) return original.xml;
    const events = yield* Stream.make(original.xml).pipe(
      Stream.pipeThroughChannel(Xml.decode({ namespaces: "strict", maxDepth: 160 })),
      Stream.runCollect,
    );
    const defaultTitle = (model: Manifest) =>
      model.organizations.find((o) => o.identifier === model.defaultOrganization)?.title;
    const newTitle = defaultTitle(manifest);
    const titleChanged = newTitle !== defaultTitle(original.manifest);
    const resources = new Map(manifest.resources.map((r) => [r.identifier, r]));
    const oldResources = new Map(original.manifest.resources.map((r) => [r.identifier, r]));
    const stack: Xml.StartElement[] = [];
    const output: Xml.Event[] = [];
    let title: string | undefined;
    let extra: readonly string[] = [];
    let prefix = "";
    let namespace: string | undefined;
    const insertFiles = () => {
      for (const href of extra) {
        output.push(
          { _tag: "StartElement", name: prefix + "file", attributes: { href } },
          { _tag: "EndElement", name: prefix + "file" },
        );
      }
      extra = [];
    };
    for (const event of events) {
      if (event._tag === "StartElement") {
        if (stack.length === 0) namespace = event.namespace;
        const parent = stack.at(-1);
        if (event.namespace === namespace && parent?.namespace === namespace) {
          if (
            titleChanged &&
            stack.length === 3 &&
            parent?.localName === "organization" &&
            event.localName === "title" &&
            parent.attributes.identifier === manifest.defaultOrganization
          ) {
            title = newTitle;
          }
          if (
            stack.length === 2 &&
            parent?.localName === "resources" &&
            event.localName === "resource"
          ) {
            const id = event.attributes.identifier!;
            const added =
              resources.get(id)?.files.slice(oldResources.get(id)?.files.length ?? 0) ?? [];
            const base = [...stack, event].map((e) => e.attributes["xml:base"] ?? "").join("");
            if (added.some((path) => !path.startsWith(base)))
              return yield* new ManifestError({
                message: "New asset must be under xml:base " + base,
              });
            extra = added.map((path) => path.slice(base.length));
            prefix = event.name.slice(0, -"resource".length);
          }
          if (
            stack.length === 3 &&
            parent?.localName === "resource" &&
            event.localName === "dependency"
          )
            insertFiles();
        }
        stack.push(event);
        output.push(event);
        if (title !== undefined && stack.length === 4) output.push({ _tag: "Text", text: title });
        continue;
      }
      if (event._tag === "EndElement") {
        if (stack.length === 3 && event.localName === "resource") insertFiles();
        if (stack.length === 4) title = undefined;
        stack.pop();
      }
      if (title === undefined || event._tag !== "Text") output.push(event);
    }
    const chunks = yield* Stream.fromIterable(output).pipe(
      Stream.pipeThroughChannel(Xml.encodeString()),
      Stream.runCollect,
    );
    return new TextEncoder().encode(chunks.join(""));
  });
