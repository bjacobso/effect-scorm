import { Effect } from "effect";
import { defaultOrganization, type Manifest, type Item } from "./Manifest.js";
import { ManifestError } from "./Diagnostic.js";

export interface Launch {
  readonly item: Item;
  readonly resource: string;
  readonly href: string;
}
const withParameters = (href: string, parameters?: string) => {
  if (!parameters) return href;
  const hash = href.indexOf("#");
  const path = hash === -1 ? href : href.slice(0, hash);
  return (
    path +
    (path.includes("?") ? "&" : "?") +
    parameters.replace(/^[?&]/, "") +
    (hash === -1 ? "" : href.slice(hash))
  );
};
/** Document order only. No SCORM 2004 sequencing rules are evaluated. */
export const linear = (manifest: Manifest) =>
  Effect.gen(function* () {
    const organization = yield* defaultOrganization(manifest);
    const resources = new Map(manifest.resources.map((r) => [r.identifier, r]));
    const launches: Launch[] = [];
    const pending = organization.items.slice().reverse();
    while (pending.length) {
      const item = pending.pop()!;
      if (item.identifierref) {
        const r = resources.get(item.identifierref);
        if (!r?.href)
          return yield* new ManifestError({ message: "Missing launch: " + item.identifierref });
        launches.push({
          item,
          resource: r.identifier,
          href: withParameters(r.href, item.parameters),
        });
      }
      if (item.items) for (let i = item.items.length - 1; i >= 0; i--) pending.push(item.items[i]!);
    }
    return launches;
  });
export const first = (manifest: Manifest) =>
  Effect.flatMap(linear(manifest), (items) =>
    items[0]
      ? Effect.succeed(items[0])
      : Effect.fail(new ManifestError({ message: "No launchable items" })),
  );
