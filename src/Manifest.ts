import { Effect, Schema, Stream } from "effect";
import { Xml } from "effect/encoding";
import { ManifestError } from "./Diagnostic.js";
import { Name } from "./Identifier.js";
import { Organization } from "./Organization.js";
import { Resource } from "./Resource.js";
import { Version } from "./Version.js";
import type { Item } from "./Item.js";
import { getter } from "./Codec.js";
export type { Item, Organization, Resource, Version };

export const Manifest = Schema.Struct({
  identifier: Name,
  version: Version,
  defaultOrganization: Name,
  organizations: Schema.Array(Organization),
  resources: Schema.Array(Resource),
});
export type Manifest = typeof Manifest.Type;
export const defaultOrganization = (manifest: Manifest) =>
  Effect.fromNullishOr(
    manifest.organizations.find((o) => o.identifier === manifest.defaultOrganization),
  ).pipe(
    Effect.mapError(
      () =>
        new ManifestError({
          message: "Unknown default organization: " + manifest.defaultOrganization,
        }),
    ),
  );
const legacy = {
  cp: "http://www.imsproject.org/xsd/imscp_rootv1p1p2",
  adl: "http://www.adlnet.org/xsd/adlcp_rootv1p2",
  attr: "scormtype",
};
const modern = {
  cp: "http://www.imsglobal.org/xsd/imscp_v1p1",
  adl: "http://www.adlnet.org/xsd/adlcp_v1p3",
  attr: "scormType",
};

export const singleSco = (input: {
  readonly identifier: string;
  readonly title: string;
  readonly version: Version;
  readonly href: string;
  readonly files?: readonly string[];
}): Manifest => {
  const org = input.identifier + "-org";
  const ref = input.identifier + "-resource";
  return {
    identifier: input.identifier,
    version: input.version,
    defaultOrganization: org,
    organizations: [
      {
        identifier: org,
        title: input.title,
        items: [{ identifier: input.identifier + "-item", title: input.title, identifierref: ref }],
      },
    ],
    resources: [
      {
        identifier: ref,
        scormType: "sco",
        href: input.href,
        files: [...new Set([input.href.split(/[?#]/)[0]!, ...(input.files ?? [])])],
      },
    ],
  };
};

function invalid(message: string): never {
  throw new ManifestError({ message });
}
const checked = <A>(run: () => A) =>
  Effect.try({
    try: run,
    catch: (cause) =>
      cause instanceof ManifestError
        ? cause
        : new ManifestError({ message: "Invalid manifest", cause }),
  });

const isVersion = Schema.is(Version);
const isName = Schema.is(Name);
const versionOf = (value: string): Version =>
  isVersion(value) ? value : invalid("Unsupported SCORM version: " + value);

export const validate = (manifest: Manifest) =>
  checked(() => {
    versionOf(manifest.version);
    const ids = new Set<string>();
    function register(id: string) {
      if (!isName(id)) invalid("Invalid identifier: " + id);
      if (ids.has(id)) invalid("Duplicate identifier: " + id);
      ids.add(id);
    }
    register(manifest.identifier);
    const resources = new Map(manifest.resources.map((r) => [r.identifier, r]));
    for (const r of manifest.resources) {
      register(r.identifier);
      if (r.scormType !== "sco" && r.scormType !== "asset")
        invalid("Invalid SCORM type: " + r.identifier);
      if ((r.scormType === "sco" && !r.href) || r.href === "" || r.files.some((f) => !f))
        invalid("Missing href: " + r.identifier);
      for (const dep of r.dependencies ?? [])
        if (!resources.has(dep)) invalid("Unknown dependency: " + dep);
    }
    function visit(item: Item, depth: number) {
      if (depth > 128) invalid("Item nesting exceeds 128 levels");
      register(item.identifier);
      if (!item.title.trim()) invalid("Missing item title: " + item.identifier);
      if (item.identifierref !== undefined) {
        if (manifest.version !== "1.2" && item.items?.length)
          invalid("SCORM 2004 cluster references a resource: " + item.identifier);
        if (!resources.get(item.identifierref)?.href)
          invalid("Unknown or unlaunchable resource: " + item.identifierref);
      } else if (!item.items?.length) invalid("Leaf item needs identifierref: " + item.identifier);
      for (const child of item.items ?? []) visit(child, depth + 1);
    }
    if (!manifest.organizations.some((o) => o.identifier === manifest.defaultOrganization))
      invalid("Unknown default organization: " + manifest.defaultOrganization);
    for (const org of manifest.organizations) {
      register(org.identifier);
      if (!org.title.trim() || !org.items.length)
        invalid("Organization needs title and items: " + org.identifier);
      for (const item of org.items) visit(item, 1);
    }
    return manifest;
  });

type Element = Xml.Element;
const children = (e: Element, name: string) =>
  e.children.filter(
    (c): c is Element =>
      typeof c !== "string" && c.localName === name && c.namespace === e.namespace,
  );
function child(e: Element, name: string) {
  const found = children(e, name);
  if (found.length !== 1) invalid("Expected one " + name + " in " + e.name);
  return found[0]!;
}
const content = (e: Element, name: string) =>
  child(e, name)
    .children.filter((c) => typeof c === "string")
    .join("")
    .trim();
const attr = (e: Element, name: string) =>
  e.attributes[name] ?? invalid("Missing " + name + " on " + e.name);
const base = (e: Element) => {
  const value = e.attributes["xml:base"] ?? "";
  if (value && !value.endsWith("/")) invalid("Expected directory xml:base");
  return value;
};
function parseItem(e: Element): Item {
  const { identifierref, parameters } = e.attributes;
  const items = children(e, "item").map(parseItem);
  return {
    identifier: attr(e, "identifier"),
    title: content(e, "title"),
    ...(identifierref !== undefined && { identifierref }),
    ...(parameters !== undefined && { parameters }),
    ...(items.length > 0 && { items }),
  };
}

function fromXml(root: Element): Manifest {
  if (root.localName !== "manifest") invalid("Expected manifest root");
  const metadata = child(root, "metadata");
  if (content(metadata, "schema") !== "ADL SCORM") invalid("Expected ADL SCORM metadata");
  const version = versionOf(content(metadata, "schemaversion"));
  const ns = version === "1.2" ? legacy : modern;
  if (root.namespace !== ns.cp) invalid("Unexpected content packaging namespace");
  const orgs = child(root, "organizations");
  const resources = child(root, "resources");
  const commonBase = base(root) + base(resources);
  return {
    identifier: attr(root, "identifier"),
    version,
    defaultOrganization: attr(orgs, "default"),
    organizations: children(orgs, "organization").map((o) => ({
      identifier: attr(o, "identifier"),
      title: content(o, "title"),
      items: children(o, "item").map(parseItem),
    })),
    resources: children(resources, "resource").map((r) => {
      const key = Object.keys(r.attributes).find((k) => {
        if (!k.endsWith(":" + ns.attr)) return false;
        const binding = "xmlns:" + k.split(":")[0];
        return (
          (r.attributes[binding] ?? resources.attributes[binding] ?? root.attributes[binding]) ===
          ns.adl
        );
      });
      const scormType = key && r.attributes[key];
      if (scormType !== "sco" && scormType !== "asset") invalid("Expected ADL " + ns.attr);
      if (attr(r, "type") !== "webcontent") invalid("Expected webcontent resource");
      const prefix = commonBase + base(r);
      const dependencies = children(r, "dependency").map((d) => attr(d, "identifierref"));
      return {
        identifier: attr(r, "identifier"),
        scormType,
        ...(r.attributes.href !== undefined && { href: prefix + attr(r, "href") }),
        files: children(r, "file").map((f) => prefix + base(f) + attr(f, "href")),
        ...(dependencies.length > 0 && { dependencies }),
      };
    }),
  };
}

export const parseDocument = (xml: string | Uint8Array) =>
  Effect.gen(function* () {
    const options = { namespaces: "strict", maxDepth: 160 } as const;
    const events =
      typeof xml === "string"
        ? Stream.make(xml).pipe(Stream.pipeThroughChannel(Xml.decodeString(options)))
        : Stream.make(xml).pipe(Stream.pipeThroughChannel(Xml.decode(options)));
    const roots = yield* events.pipe(
      Stream.pipeThroughChannel(Xml.elements<Xml.XmlError>(["*"])),
      Stream.runCollect,
    );
    const root = roots[0]!;
    const manifest = yield* checked(() => fromXml(root));
    return { root, manifest };
  });

const element = (
  name: string,
  attributes: Record<string, string> = {},
  children: Element["children"] = [],
): Element => ({ name, attributes, children });
const title = (value: string) => element("title", {}, [value]);
function itemXml(item: Item): Element {
  const { identifier, identifierref, parameters } = item;
  return element(
    "item",
    {
      identifier,
      ...(identifierref && { identifierref }),
      ...(parameters !== undefined && { parameters }),
    },
    [title(item.title), ...(item.items ?? []).map(itemXml)],
  );
}
export const serializeManifest = (manifest: Manifest) =>
  Effect.gen(function* () {
    yield* validate(manifest);
    const ns = manifest.version === "1.2" ? legacy : modern;
    const root = element(
      "manifest",
      { identifier: manifest.identifier, xmlns: ns.cp, "xmlns:adlcp": ns.adl },
      [
        element("metadata", {}, [
          element("schema", {}, ["ADL SCORM"]),
          element("schemaversion", {}, [manifest.version]),
        ]),
        element(
          "organizations",
          { default: manifest.defaultOrganization },
          manifest.organizations.map((o) =>
            element("organization", { identifier: o.identifier }, [
              title(o.title),
              ...o.items.map(itemXml),
            ]),
          ),
        ),
        element(
          "resources",
          {},
          manifest.resources.map((r) =>
            element(
              "resource",
              {
                identifier: r.identifier,
                type: "webcontent",
                ["adlcp:" + ns.attr]: r.scormType,
                ...(r.href && { href: r.href }),
              },
              [
                ...r.files.map((href) => element("file", { href })),
                ...(r.dependencies ?? []).map((identifierref) =>
                  element("dependency", { identifierref }),
                ),
              ],
            ),
          ),
        ),
      ],
    );
    const chunks = yield* Stream.fromIterable(Xml.toEvents(root)).pipe(
      Stream.pipeThroughChannel(Xml.encodeString()),
      Stream.runCollect,
    );
    return chunks.join("");
  });

export const parseManifest = (xml: string | Uint8Array) =>
  Effect.flatMap(parseDocument(xml), ({ manifest }) => validate(manifest));
export const FromXml = Schema.String.pipe(
  Schema.decodeTo(Manifest, {
    decode: getter((xml: string) => parseManifest(xml)),
    encode: getter(serializeManifest),
  }),
);
