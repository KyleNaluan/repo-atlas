import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { diffFixture, formatDifference } from "./diff.js";
import { pinnedContext } from "./pinned.js";
import { measurePythonFlow } from "./python.js";
import { HAND_WRITTEN, measureSwePrepFlow } from "./swe-prep.js";
import type { ProbeContext } from "../../src/probes/types.js";

interface Subject {
  name: string;
  measure: (ctx: ProbeContext) => Promise<unknown>;
  handWritten: readonly string[];
}

const SUBJECTS: readonly Subject[] = [
  { name: "swe-prep", measure: measureSwePrepFlow, handWritten: HAND_WRITTEN },
  { name: "data-science-agent", measure: measurePythonFlow, handWritten: [] },
];

const USAGE = `usage: check-flow-fixtures ${SUBJECTS.map((s) => `--${s.name} <clone>`).join(" ")}`;
const FIXTURES = fileURLToPath(new URL("../../test/fixtures/", import.meta.url));

/**
 * Refuse a clone that does not hold the whole pinned tree.
 *
 * `treeContext` reads a blob it cannot get as an absent file, so a partial clone
 * would come back as drift in the probes rather than as a clone to fix.
 */
const assertHolds = (clone: string, sha: string): void => {
  let missing: string[];
  try {
    missing = execFileSync("git", ["rev-list", "--objects", "--no-walk", "--missing=print", sha], {
      cwd: clone,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    })
      .split("\n")
      .filter((line) => line.startsWith("?"));
  } catch {
    throw new Error(`${clone} is not a git clone`);
  }
  // git lists a commit it does not have as one more missing object, and exits 0.
  if (missing.includes(`?${sha}`)) {
    throw new Error(`${clone} does not hold the pinned commit ${sha}; fetch it there first`);
  }
  if (missing.length > 0) {
    throw new Error(`${clone} is a partial clone missing ${missing.length} objects of ${sha}; use a full clone`);
  }
};

export const checkFlowFixtures = async (argv: string[], fixtures: string = FIXTURES): Promise<0 | 1 | 2> => {
  // A partial clone answers a missing object by fetching it. This check promises
  // no network and no credential prompt, so git is told not to.
  process.env["GIT_NO_LAZY_FETCH"] = "1";

  let clones: Record<string, string | undefined>;
  try {
    clones = parseArgs({
      args: argv,
      options: Object.fromEntries(SUBJECTS.map((s) => [s.name, { type: "string" as const }])),
    }).values as Record<string, string | undefined>;
  } catch (error) {
    console.error(`${(error as Error).message}\n${USAGE}`);
    return 2;
  }
  const unnamed = SUBJECTS.filter((s) => clones[s.name] === undefined);
  if (unnamed.length > 0) {
    console.error(`no clone given for ${unnamed.map((s) => s.name).join(" or ")}\n${USAGE}`);
    return 2;
  }

  let differs = false;
  let unchecked = false;
  for (const subject of SUBJECTS) {
    const file = `${subject.name}.flow-producer.json`;
    try {
      const saved = JSON.parse(readFileSync(join(fixtures, file), "utf8")) as { subject_sha: string };
      const clone = resolve(clones[subject.name]!);
      assertHolds(clone, saved.subject_sha);
      const regenerated = await subject.measure(pinnedContext(clone, saved.subject_sha));
      const { differences, skipped } = diffFixture(saved, regenerated, subject.handWritten);
      const at = `${file} at ${saved.subject_sha.slice(0, 7)}`;
      if (differences.length === 0) {
        console.log(`ok       ${at} matches what the code produces`);
      } else {
        differs = true;
        console.error(
          `DIFFERS  ${at}: ${differences.length} difference${differences.length === 1 ? "" : "s"} (- saved, + regenerated)\n\n` +
            `${differences.map(formatDifference).join("\n\n")}\n`,
        );
      }
      if (skipped.length > 0) {
        console.log(`         ${skipped.length} hand-written fields not compared: ${skipped.join(", ")}`);
      }
    } catch (error) {
      unchecked = true;
      console.error(`NOT CHECKED  ${file}: ${(error as Error).message}`);
    }
  }
  if (differs) {
    console.error(
      "The code no longer produces the saved fixtures. If that is a regression, fix the code; " +
        "if it is intended, edit the fixture and the parity assertions that read it. This check never writes them.",
    );
  }
  return unchecked ? 2 : differs ? 1 : 0;
};
