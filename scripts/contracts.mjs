// Deliberately small, fail-closed generator for the public Rust DTO subset.
// It accepts named structs and internally tagged struct enums, not arbitrary Rust.
import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  renameSync,
  rmSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
const source = readFileSync(
  new URL("../crates/domain/src/models.rs", import.meta.url),
  "utf8",
);
const camel = (value) => value.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
function split(s) {
  let depth = 0,
    start = 0,
    out = [];
  for (let i = 0; i < s.length; i++) {
    if ("<{(".includes(s[i])) depth++;
    if (">})".includes(s[i])) depth--;
    if (s[i] === "," && depth === 0) {
      out.push(s.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(s.slice(start).trim());
  return out.filter(Boolean);
}
function body(start) {
  let depth = 1,
    i = start;
  for (; i < source.length && depth; i++) {
    if (source[i] === "{") depth++;
    if (source[i] === "}") depth--;
  }
  if (depth) throw Error("Unclosed contract");
  return source.slice(start, i - 1);
}
function type(t) {
  t = t.trim();
  if (t === "u8")
    return ["number", { type: "integer", minimum: 0, maximum: 255 }];
  if (/^(f64|u32|u64|usize|i32)$/.test(t))
    return ["number", { type: t === "f64" ? "number" : "integer" }];
  if (t === "String") return ["string", { type: "string" }];
  if (t === "bool") return ["boolean", { type: "boolean" }];
  let m;
  if ((m = t.match(/^Vec<(.+)>$/))) {
    const a = type(m[1]);
    return [`Array<${a[0]}>`, { type: "array", items: a[1] }];
  }
  if ((m = t.match(/^Option<(.+)>$/))) {
    const a = type(m[1]);
    return [`${a[0]} | null`, { anyOf: [a[1], { type: "null" }] }];
  }
  if ((m = t.match(/^BTreeMap<String,\s*(.+)>$/))) {
    const a = type(m[1]);
    return [
      `Record<string, ${a[0]}>`,
      { type: "object", additionalProperties: a[1] },
    ];
  }
  if (/^[A-Z]\w+$/.test(t)) return [t, { $ref: `#/$defs/${t}` }];
  throw Error(`Unsupported Rust type: ${t}`);
}
function fields(s) {
  return split(s).map((v) => {
    const optional = v.includes('skip_serializing_if = "Option::is_none"');
    const m = v
      .replace('#[serde(default, skip_serializing_if = "Option::is_none")]', "")
      .replace(/#\[serde\(default\)\]\s*/g, "")
      .trim()
      .match(/^(?:pub\s+)?(\w+)\s*:\s*(.+)$/s);
    if (!m) throw Error(`Unsupported field: ${v}`);
    return {
      name: camel(m[1]),
      optional,
      rustType: m[2],
      ...Object.fromEntries(["ts", "schema"].map((k, i) => [k, type(m[2])[i]])),
    };
  });
}
const definitions = {},
  types = [];
for (const m of source.matchAll(/pub\s+(struct|enum)\s+(\w+)\s*\{/g)) {
  const b = body(m.index + m[0].length),
    name = m[2];
  if (m[1] === "struct") {
    const f = fields(b);
    types.push(
      `export interface ${name} {\n${f.map((x) => `  ${x.name}${x.optional ? "?" : ""}: ${x.ts};`).join("\n")}\n}`,
    );
    definitions[name] = {
      type: "object",
      additionalProperties: false,
      properties: Object.fromEntries(f.map((x) => [x.name, x.schema])),
      required: f
        .filter((x) => !x.rustType.startsWith("Option<"))
        .map((x) => x.name),
    };
  } else {
    const units = split(b);
    if (units.every((v) => /^\w+$/.test(v))) {
      const names = units.map((v) => v[0].toLowerCase() + v.slice(1));
      types.push(
        `export type ${name} = ${names.map((v) => `'${v}'`).join(" | ")};`,
      );
      definitions[name] = { type: "string", enum: names };
      continue;
    }
    const variants = split(b).map((v) => {
      const x = v.match(/^(\w+)\s*\{(.*)\}$/s);
      if (!x) throw Error(`Unsupported variant: ${v}`);
      return {
        name: x[1][0].toLowerCase() + x[1].slice(1),
        fields: fields(x[2]),
      };
    });
    types.push(
      `export type ${name} =\n${variants.map((v) => `  | { type: '${v.name}'; ${v.fields.map((f) => `${f.name}: ${f.ts};`).join(" ")} }`).join("\n")};`,
    );
    definitions[name] = {
      oneOf: variants.map((v) => ({
        type: "object",
        additionalProperties: false,
        properties: {
          type: { const: v.name },
          ...Object.fromEntries(v.fields.map((f) => [f.name, f.schema])),
        },
        required: ["type", ...v.fields.map((f) => f.name)],
      })),
    };
  }
}
const out = resolve("packages/contracts");
mkdirSync(out, { recursive: true });
const outputs = [
  [
    "index.ts",
    "// Generated from crates/domain/src/models.rs. Do not edit.\n\n" +
      types.join("\n\n") +
      "\n",
  ],
  [
    "project.schema.json",
    JSON.stringify(
      {
        $schema: "https://json-schema.org/draft/2020-12/schema",
        $ref: "#/$defs/ProjectSnapshot",
        $defs: definitions,
      },
      null,
      2,
    ) + "\n",
  ],
];
for (const [name, data] of outputs) {
  const path = resolve(out, name);
  if (process.argv.includes("--check")) {
    if (readFileSync(path, "utf8") !== data)
      throw Error(`Stale contract: ${name}`);
  } else if (!existsSync(path) || readFileSync(path, "utf8") !== data) {
    const temporary = path + "." + randomUUID() + ".tmp";
    try {
      writeFileSync(temporary, data, { flag: "wx" });
      renameSync(temporary, path);
    } finally {
      rmSync(temporary, { force: true });
    }
  }
}
console.log(`${types.length} contrats Rust → TypeScript et JSON Schema`);
