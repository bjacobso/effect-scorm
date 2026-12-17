import { render } from "./Document.js";
import { Effect, Function as Fn, Pipeable, type Stream } from "effect";
import { StreamAdapter } from "effect-zip";
import type { Asset } from "./Asset.js";
import type { Sco } from "./Sco.js";
import * as Manifest from "./Manifest.js";
import { PackageError } from "./Diagnostic.js";
import { checkEntries, checkFiles, manifestName, resolveHref } from "./Package.js";
import { toHref } from "./Path.js";
import * as Version from "./Version.js";

export interface Original {
  readonly xml: Uint8Array;
  readonly manifest: Manifest.Manifest;
  readonly comment: string;
}

export class Course<E = never, R = never> extends Pipeable.Class {
  constructor(
    readonly manifest: Manifest.Manifest,
    readonly assets: readonly Asset<E, R>[],
    readonly original?: Original,
  ) {
    super();
  }
  readFile(href: string) {
    return Effect.gen({ self: this }, function* () {
      const path = yield* resolveHref(href);
      if (path === manifestName) return yield* render(this.manifest, this.original);
      const asset = this.assets.find((a) => a.name === path && !a.isDirectory);
      if (!asset) return yield* new PackageError({ path, message: "Missing asset: " + path });
      return yield* StreamAdapter.collectBytes(asset.data);
    });
  }
  readText(href: string) {
    return Effect.map(this.readFile(href), (bytes) => new TextDecoder().decode(bytes));
  }
}
type Sources<S extends Sco<unknown, unknown>> = S["assets"][number]["data"];
interface Input<S extends Sco<unknown, unknown>> {
  readonly identifier: string;
  readonly title: string;
  readonly version: Version.Input;
  readonly items: readonly S[];
}
export function make<const S extends Sco<unknown, unknown>>(
  input: Input<S>,
): Course<Stream.Error<Sources<S>>, Stream.Services<Sources<S>>>;
export function make(input: Input<Sco<unknown, unknown>>) {
  const org = input.identifier + "-org";
  return new Course(
    {
      identifier: input.identifier,
      version: Version.normalize(input.version),
      defaultOrganization: org,
      organizations: [
        {
          identifier: org,
          title: input.title,
          items: input.items.map((s) => ({
            identifier: s.identifier,
            title: s.title,
            identifierref: s.identifier + "-resource",
            ...(s.parameters !== undefined && { parameters: s.parameters }),
            ...(s.grading && { grading: s.grading }),
            ...(s.primaryObjective !== undefined && { primaryObjective: s.primaryObjective }),
            ...(s.objectives && { objectives: s.objectives }),
            ...(s.launchData !== undefined && { launchData: s.launchData }),
          })),
        },
      ],
      resources: input.items.map((s) => ({
        identifier: s.identifier + "-resource",
        scormType: "sco",
        href: s.launch,
        files: s.assets.map((a) => toHref(a.name)),
      })),
    },
    input.items.flatMap((s) => s.assets),
  );
}
export const setTitle: {
  (title: string): <E, R>(self: Course<E, R>) => Course<E, R>;
  <E, R>(self: Course<E, R>, title: string): Course<E, R>;
} = Fn.dual(
  2,
  <E, R>(self: Course<E, R>, title: string) =>
    new Course(
      {
        ...self.manifest,
        organizations: self.manifest.organizations.map((o) =>
          o.identifier === self.manifest.defaultOrganization ? { ...o, title } : o,
        ),
      },
      self.assets,
      self.original,
    ),
);

export const addAsset: {
  <E2, R2>(asset: Asset<E2, R2>): <E, R>(self: Course<E, R>) => Course<E | E2, R | R2>;
  <E, R, E2, R2>(self: Course<E, R>, asset: Asset<E2, R2>): Course<E | E2, R | R2>;
} = Fn.dual(2, <E, R, E2, R2>(self: Course<E, R>, asset: Asset<E2, R2>) => {
  const target =
    self.manifest.resources.find((r) => r.scormType === "sco") ?? self.manifest.resources[0];
  const resources = self.manifest.resources.map((r) =>
    r === target ? { ...r, files: [...r.files, toHref(asset.name)] } : r,
  );
  return new Course<E | E2, R | R2>(
    { ...self.manifest, resources },
    [...self.assets, asset],
    self.original,
  );
});

export const replaceAsset: {
  <E2, R2>(asset: Asset<E2, R2>): <E, R>(self: Course<E, R>) => Course<E | E2, R | R2>;
  <E, R, E2, R2>(self: Course<E, R>, asset: Asset<E2, R2>): Course<E | E2, R | R2>;
} = Fn.dual(
  2,
  <E, R, E2, R2>(self: Course<E, R>, asset: Asset<E2, R2>) =>
    new Course<E | E2, R | R2>(
      self.manifest,
      self.assets.map((a) => (a.name === asset.name ? asset : a)),
      self.original,
    ),
);

export const validate = <E, R>(self: Course<E, R>) =>
  Effect.gen(function* () {
    yield* Manifest.validate(self.manifest);
    const files = yield* checkEntries([{ name: manifestName }, ...self.assets]);
    yield* checkFiles(self.manifest, files);
    return self;
  });
