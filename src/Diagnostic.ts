import { Data } from "effect";
import type { Xml } from "effect/encoding";
import type { Diagnostic as Zip } from "effect-zip";

export class ManifestError extends Data.TaggedError("ManifestError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export class PackageError extends Data.TaggedError("PackageError")<{
  readonly message: string;
  readonly path: string;
}> {}

export type ScormError = ManifestError | PackageError | Xml.XmlError | Zip.ZipError;

export interface Location {
  readonly line: number;
  readonly column: number;
}
export interface Diagnostic {
  readonly _tag:
    | "InvalidIdentifier"
    | "DuplicateIdentifier"
    | "UnknownOrganization"
    | "UnknownResource"
    | "MissingDependency"
    | "MissingResourceFile"
    | "InvalidPath"
    | "InvalidManifest"
    | "InvalidActivity"
    | "DuplicateEntry"
    | "InvalidResource";
  readonly severity: "error" | "warning";
  readonly message: string;
  readonly identifier?: string;
  readonly resource?: string;
  readonly path?: string;
  readonly location?: Location;
}
