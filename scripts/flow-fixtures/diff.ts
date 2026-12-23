/**
 * The difference between a saved fixture and a fresh measurement, named by path.
 *
 * A line diff of the two files would point at `"links": 31` without saying whose
 * links they are, and would report one vanished Flow as a change to every Flow
 * after it. Rows are therefore matched on the field that identifies them.
 */
type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export interface Difference {
  path: string;
  /** Absent when only the regenerated side holds the field. */
  saved?: Json;
  /** Absent when only the saved side holds the field. */
  regenerated?: Json;
}

/** The first of these that every row on both sides carries, uniquely, identifies the row. */
const ROW_KEYS = ["probe_id", "id", "title", "to"] as const;

const isObject = (value: Json | undefined): value is { [key: string]: Json } =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const rowKey = (a: Json[], b: Json[]): string | undefined =>
  ROW_KEYS.find((key) =>
    [a, b].every((rows) => {
      const values = rows.map((row) => (isObject(row) ? row[key] : undefined));
      return values.every((v) => typeof v === "string") && new Set(values).size === rows.length;
    }),
  );

const compare = (path: string, saved: Json | undefined, regenerated: Json | undefined, out: Difference[]): void => {
  if (isObject(saved) && isObject(regenerated)) {
    for (const key of new Set([...Object.keys(saved), ...Object.keys(regenerated)])) {
      compare(path === "" ? key : `${path}.${key}`, saved[key], regenerated[key], out);
    }
    return;
  }
  if (Array.isArray(saved) && Array.isArray(regenerated)) {
    const key = rowKey(saved, regenerated);
    if (key !== undefined) {
      const rows = (list: Json[]) => new Map(list.map((row) => [(row as { [k: string]: Json })[key] as string, row]));
      const [before, after] = [rows(saved), rows(regenerated)];
      for (const id of new Set([...before.keys(), ...after.keys()])) {
        compare(`${path}[${id}]`, before.get(id), after.get(id), out);
      }
      const shared = (from: Map<string, Json>, other: Map<string, Json>) => [...from.keys()].filter((id) => other.has(id));
      const [was, is] = [shared(before, after), shared(after, before)];
      if (was.join("\n") !== is.join("\n")) out.push({ path: `${path} (order)`, saved: was, regenerated: is });
      return;
    }
  }
  if (JSON.stringify(saved) !== JSON.stringify(regenerated)) {
    out.push({
      path,
      ...(saved === undefined ? {} : { saved }),
      ...(regenerated === undefined ? {} : { regenerated }),
    });
  }
};

/**
 * `ignored` names fields by path, with `[*]` for any row. Only fields the
 * measurement does not produce are skipped: one it does produce is compared
 * whatever the list says.
 */
export const diffFixture = (
  saved: unknown,
  regenerated: unknown,
  ignored: readonly string[] = [],
): { differences: Difference[]; skipped: string[] } => {
  const all: Difference[] = [];
  // Through JSON, so a field the measurement left `undefined` is absent, as it
  // would be in the file.
  compare("", saved as Json, JSON.parse(JSON.stringify(regenerated)) as Json, all);
  const isIgnored = (d: Difference): boolean =>
    d.regenerated === undefined && ignored.includes(d.path.replace(/\[[^\]]*\]/g, "[*]"));
  return {
    differences: all.filter((d) => !isIgnored(d)),
    skipped: all.filter(isIgnored).map((d) => d.path),
  };
};

const lines = (sign: string, value: Json): string[] =>
  (typeof value === "string" ? value : JSON.stringify(value, null, 2)).split("\n").map((line) => `    ${sign} ${line}`);

/** Two lists as one, so a component that left a list of twenty-five is one `-` line. */
const listLines = (saved: Json[], regenerated: Json[]): string[] => {
  const [a, b] = [saved.map((v) => JSON.stringify(v)), regenerated.map((v) => JSON.stringify(v))];
  const common = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      common[i]![j] = a[i] === b[j] ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
    }
  }
  const out: string[] = [];
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      out.push(`      ${a[i]}`);
      i += 1;
      j += 1;
    } else if (j >= b.length || (i < a.length && common[i + 1]![j]! >= common[i]![j + 1]!)) {
      out.push(`    - ${a[i]}`);
      i += 1;
    } else {
      out.push(`    + ${b[j]}`);
      j += 1;
    }
  }
  return out;
};

export const formatDifference = (d: Difference): string => {
  if (Array.isArray(d.saved) && Array.isArray(d.regenerated)) {
    return [`  ${d.path}`, ...listLines(d.saved, d.regenerated)].join("\n");
  }
  const note =
    d.saved === undefined ? "  (not in the saved fixture)" : d.regenerated === undefined ? "  (no longer produced)" : "";
  return [
    `  ${d.path}${note}`,
    ...(d.saved === undefined ? [] : lines("-", d.saved)),
    ...(d.regenerated === undefined ? [] : lines("+", d.regenerated)),
  ].join("\n");
};
