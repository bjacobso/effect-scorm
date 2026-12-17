import { Data } from "effect";
import type { Xml } from "effect/encoding";
import type { Diagnostic } from "effect-zip";

export class ManifestError extends Data.TaggedError("ManifestError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export class PackageError extends Data.TaggedError("PackageError")<{
  readonly message: string;
  readonly path: string;
}> {}

export type ScormError = ManifestError | PackageError | Xml.XmlError | Diagnostic.ZipError;
