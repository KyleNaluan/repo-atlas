/**
 * The drift check on the committed Flow-producer fixtures.
 *
 * Intent, from the request that asked for it: a change to the code that produces
 * those fixtures must not go unnoticed; the check reads local clones at the pinned
 * commits, fails with a readable diff, needs no credentials, and never overwrites
 * a saved fixture.
 *
 * The two real subjects are not in this repository, so the end-to-end cases run
 * the whole check over two small repositories shaped like them, each with a saved
 * fixture worked out from the sources below. The diff cases use the real committed
 * fixtures.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { checkFlowFixtures } from "../../scripts/flow-fixtures/check.js";
import { diffFixture, formatDifference } from "../../scripts/flow-fixtures/diff.js";
import { buildTree } from "../probes/flow-subject.js";

/* ---------------------------------------------------------- subjects */

const reader = (type: string, method: string, read: string, derivation: string): string => `package app;

import org.springframework.stereotype.Service;

@Service
public class ${type} {
  private final SubmissionRepository submissions;

  ${type}(SubmissionRepository submissions) {
    this.submissions = submissions;
  }

  public State ${method}(UUID userId) {
    return ${derivation}.evaluate(submissions.${read}(userId));
  }
}
`;

const derivation = (name: string): string => `package app;

public final class ${name} {
  public static State evaluate(List<Row> rows) {
    return new State(rows.size());
  }
}
`;

const CONTROLLER = `package app;

import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/attempts")
public class AttemptController {
  private final SubmissionRepository submissions;

  AttemptController(SubmissionRepository submissions) {
    this.submissions = submissions;
  }

  @PostMapping("/{id}/submissions")
  public void submit(@PathVariable UUID id) {
    submissions.insert(id);
  }
}
`;

const JAVA_SUBJECT: Record<string, string> = {
  "backend/AttemptController.java": CONTROLLER,
  "backend/SubmissionRepository.java": `package app;

import org.springframework.stereotype.Repository;

@Repository
public class SubmissionRepository {
  private final JdbcClient jdbc;

  SubmissionRepository(JdbcClient jdbc) {
    this.jdbc = jdbc;
  }

  public void insert(UUID id) {
    jdbc.sql("INSERT INTO submission (id) VALUES (:id)").update();
  }

  public List<Row> passedRows(UUID userId) {
    return jdbc.sql("SELECT id FROM submission WHERE outcome = 'PASSED'").list();
  }

  public List<Row> failedRows(UUID userId) {
    return jdbc.sql("SELECT id FROM submission WHERE outcome = 'FAILED'").list();
  }

  public List<Row> allRows(UUID userId) {
    return jdbc.sql("SELECT id FROM submission").list();
  }
}
`,
  "backend/Learned.java": reader("Learned", "learned", "passedRows", "Criterion"),
  "backend/Confusion.java": reader("Confusion", "confused", "failedRows", "Pairs"),
  "backend/Priority.java": reader("Priority", "priority", "allRows", "Quality"),
  "backend/Criterion.java": derivation("Criterion"),
  "backend/Pairs.java": derivation("Pairs"),
  "backend/Quality.java": derivation("Quality"),
  "backend/State.java": "package app;\n\npublic record State(int count) {}\n",
  "frontend/Practice.ts": `export async function submit(id: string) {
  await fetch(\`/api/attempts/\${id}/submissions\`, { method: 'POST' })
}
`,
  "ops/cue.service": "[Service]\nExecStart=/opt/cue.sh\n",
};

const PYTHON_SUBJECT: Record<string, string> = {
  "app/__init__.py": "",
  "app/graph.py": `from langgraph.graph import END, StateGraph


def build() -> object:
    def ingest(state: dict) -> dict:
        return state

    def deliver(state: dict) -> dict:
        return state

    graph = StateGraph(dict)
    graph.add_node("ingest", ingest)
    graph.add_node("deliver", deliver)
    graph.set_entry_point("ingest")
    graph.add_edge("ingest", "deliver")
    graph.add_edge("deliver", END)
    return graph.compile()
`,
};

/* ---------------------------------------------------- saved fixtures */

const ranEmpty = (probe_id: string) => ({
  probe_id,
  status: "ran",
  entries: 0,
  verified_by_the_gate: [],
  cut_by_reason: {},
});

/**
 * What the sources above amount to, counted by reading them. The id suffixes are
 * path hashes, so those alone were copied from a run.
 */
const savedJava = (sha: string) => ({
  note: "Written by a person.",
  subject_sha: sha,
  reference_narrative: {
    what: "Written by a person.",
    route: "POST /api/attempts/{}/submissions",
    candidate_id: "fl-http-attemptcontroller-submit-f22e36a9",
    outcome: "verified",
    steps: 3,
    links: 2,
    transport_links: 1,
    narrative_depth: 3,
    components: ["Practice.ts", "POST /api/attempts/{}/submissions", "SubmissionRepository"],
    archetype: "request_response",
  },
  lineage_narrative: {
    record: "SubmissionRepository",
    candidate_id: "fl-record-submissionrepository-passedrows-1cfce9ba",
    outcome: "verified",
    archetype: "shared_state_lineage",
    steps: 7,
    links: 6,
    narrative_depth: 3,
    branches: [
      { to: "Confusion", label: "failedRows(...) where outcome = 'FAILED'", cited_spans: 2 },
      { to: "Learned", label: "passedRows(...) where outcome = 'PASSED'", cited_spans: 2 },
      { to: "Priority", label: "allRows(...)", cited_spans: 2 },
    ],
    derivations: ["Pairs", "Quality", "Criterion"],
    // Six ordered pairs of branches, each denied the other's reader and its rule.
    closed_negative_claims: 12,
    caption:
      "Traced from the SubmissionRepository record to Pairs.evaluate, Quality.evaluate, Criterion.evaluate: " +
      "7 landmarks and 6 independently resolved links. No derivation drawn here reaches another: the closed " +
      "symbol graph over this subject takes none of them to any of the others.",
  },
  typescript_client: {
    modules_scanned: 1,
    fetch_clients_closed_by_the_subject: [],
    call_sites_resolved: 1,
    call_sites_cut: 0,
    routes_with_a_verified_caller: 1,
  },
  adapters: [
    {
      probe_id: "flow-java-spring-http",
      status: "ran",
      entries: 1,
      verified_by_the_gate: [
        {
          id: "fl-http-attemptcontroller-submit-f22e36a9",
          title: "POST /api/attempts/{}/submissions, browser to terminal",
          steps: 3,
          links: 2,
          narrative_depth: 3,
          archetype: "request_response",
          transport_links: 1,
        },
      ],
      cut_by_reason: {},
    },
    ranEmpty("flow-java-cli"),
    ranEmpty("flow-typescript-http-client"),
    {
      probe_id: "flow-java-shared-state",
      status: "ran",
      entries: 1,
      verified_by_the_gate: [
        {
          id: "fl-record-submissionrepository-passedrows-1cfce9ba",
          title: "SubmissionRepository: 3 independent derivations over one record",
          steps: 7,
          links: 6,
          narrative_depth: 3,
          archetype: "shared_state_lineage",
        },
      ],
      cut_by_reason: {},
    },
    ranEmpty("flow-java-spring-scheduled"),
    ranEmpty("flow-java-spring-message"),
    { ...ranEmpty("flow-systemd-unit"), entries: 1, cut_by_reason: { unresolved_exec_target: 1 } },
  ],
  entry_adapters: {
    spring_scheduled_annotations: 0,
    spring_listener_annotations: 0,
    systemd_unit_files: ["ops/cue.service"],
    units_stitched_to_a_subject_main: 0,
    exec_start_read: "/opt/cue.sh",
    reference_flows_unchanged: true,
  },
});

const savedPython = (sha: string) => ({
  note: "What the Python Flow producer yields on this subject, measured rather than asserted (#52, D5).",
  regenerate: "npx tsx scripts/measure-python-flow.ts <clone> > test/fixtures/<subject>.flow-producer.json",
  subject_sha: sha,
  entry_inventory: {
    production_python_files: 2,
    modules: 2,
    classes: 0,
    fastapi_routes_with_a_literal_path: 0,
    fastapi_routes_refused: 0,
    program_entries: 0,
    declared_langgraph_topologies: 1,
    declared_langgraph_topologies_refused: 0,
    framework_callbacks_refused: 0,
  },
  survival: { candidates: 1, verified_by_the_gate: 1, overturned_by_the_gate: 0 },
  adapters: [
    {
      probe_id: "flow-python-fastapi-http",
      status: "not_applicable",
      reason:
        "not applicable to this subject: no production Python source imports fastapi, so it declares no FastAPI HTTP surface to trace",
    },
    {
      probe_id: "flow-python-console-entry",
      status: "ran",
      candidates: 0,
      verified_by_the_gate: [],
      cut_by_reason: {},
      overturned_by_the_gate: [],
    },
    {
      probe_id: "flow-python-langgraph-pipeline",
      status: "ran",
      candidates: 1,
      verified_by_the_gate: [
        {
          title: "build, declared pipeline entry to terminal",
          steps: 2,
          links: 1,
          narrative_depth: 2,
          archetype: "unknown",
          components: ["ingest", "deliver"],
        },
      ],
      cut_by_reason: {},
      overturned_by_the_gate: [],
    },
  ],
});

/* ----------------------------------------------------------- harness */

const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

const saveAll = (java: unknown, python: unknown): string => {
  const dir = mkdtempSync(join(tmpdir(), "repo-atlas-saved-"));
  writeFileSync(join(dir, "swe-prep.flow-producer.json"), `${JSON.stringify(java, null, 2)}\n`);
  writeFileSync(join(dir, "data-science-agent.flow-producer.json"), `${JSON.stringify(python, null, 2)}\n`);
  return dir;
};

const contentsOf = (dir: string): Record<string, string> =>
  Object.fromEntries(readdirSync(dir).map((name) => [name, readFileSync(join(dir, name), "utf8")]));

const args = (java: string, python: string): string[] => ["--swe-prep", java, "--data-science-agent", python];

const committed = <T>(name: string): T =>
  JSON.parse(readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8")) as T;

let out: string;
let err: string;

beforeEach(() => {
  out = "";
  err = "";
  vi.spyOn(console, "log").mockImplementation((line: string) => void (out += `${line}\n`));
  vi.spyOn(console, "error").mockImplementation((line: string) => void (err += `${line}\n`));
});
afterEach(() => vi.restoreAllMocks());

/* ------------------------------------------------------------- tests */

describe("checking the saved fixtures against local clones", () => {
  it("matches at the pinned commit, whatever the clone has checked out", async () => {
    const [java, python] = [buildTree(JAVA_SUBJECT), buildTree(PYTHON_SUBJECT)];
    // The route is gone from the clone's own HEAD, and the graph from its working tree.
    git(java.path, "rm", "--quiet", "backend/AttemptController.java");
    git(java.path, "commit", "--quiet", "-m", "later work");
    writeFileSync(join(python.path, "app/graph.py"), "");

    const saved = saveAll(savedJava(java.sha), savedPython(python.sha));
    const code = await checkFlowFixtures(args(java.path, python.path), saved);

    expect(err).toBe("");
    expect(code).toBe(0);
    expect(out).toContain(`ok       swe-prep.flow-producer.json at ${java.sha.slice(0, 7)}`);
    expect(out).toContain(`ok       data-science-agent.flow-producer.json at ${python.sha.slice(0, 7)}`);
    // What a match does not cover is said, not left to be assumed.
    expect(out).toContain(
      "3 hand-written fields not compared: note, reference_narrative.what, entry_adapters.reference_flows_unchanged",
    );
  }, 60_000);

  it("fails on drift in either fixture, says where, and leaves both files as they were", async () => {
    const [java, python] = [buildTree(JAVA_SUBJECT), buildTree(PYTHON_SUBJECT)];
    const staleJava = savedJava(java.sha);
    staleJava.adapters[0]!.entries = 2;
    const stalePython = savedPython(python.sha);
    stalePython.adapters[2]!.verified_by_the_gate![0]!.components = ["ingest", "sweep", "deliver"];
    const saved = saveAll(staleJava, stalePython);
    const before = contentsOf(saved);

    const code = await checkFlowFixtures(args(java.path, python.path), saved);

    expect(code).toBe(1);
    expect(err).toContain(
      [
        `DIFFERS  swe-prep.flow-producer.json at ${java.sha.slice(0, 7)}: 1 difference (- saved, + regenerated)`,
        "",
        "  adapters[flow-java-spring-http].entries",
        "    - 2",
        "    + 1",
      ].join("\n"),
    );
    expect(err).toContain(
      [
        `DIFFERS  data-science-agent.flow-producer.json at ${python.sha.slice(0, 7)}: 1 difference (- saved, + regenerated)`,
        "",
        "  adapters[flow-python-langgraph-pipeline].verified_by_the_gate[build, declared pipeline entry to terminal].components",
        '      "ingest"',
        '    - "sweep"',
        '      "deliver"',
      ].join("\n"),
    );
    expect(contentsOf(saved)).toEqual(before);
  }, 60_000);

  it("refuses a partial clone instead of reporting its missing files as drift", async () => {
    const [java, python] = [buildTree(JAVA_SUBJECT), buildTree(PYTHON_SUBJECT)];
    git(java.path, "config", "uploadpack.allowFilter", "true");
    const partial = join(mkdtempSync(join(tmpdir(), "repo-atlas-partial-")), "clone");
    git(java.path, "clone", "--quiet", "--no-checkout", "--filter=blob:none", pathToFileURL(java.path).href, partial);

    const saved = saveAll(savedJava(java.sha), savedPython(python.sha));
    const code = await checkFlowFixtures(args(partial, python.path), saved);

    expect(code).toBe(2);
    expect(err).toContain(`NOT CHECKED  swe-prep.flow-producer.json: ${partial} is a partial clone missing`);
    expect(err).not.toContain("DIFFERS");
    // One unusable clone does not cost the other subject its check.
    expect(out).toContain("ok       data-science-agent.flow-producer.json");
  }, 60_000);

  it("does not pass when a subject was given no clone", async () => {
    expect(await checkFlowFixtures(["--swe-prep", "."])).toBe(2);
    expect(err).toContain("no clone given for data-science-agent");
  });

  it("hands the shell a failing exit code, from an environment holding no credentials", () => {
    const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
    const { path } = buildTree(PYTHON_SUBJECT);
    const run = spawnSync(
      process.execPath,
      ["--import", "tsx", "scripts/check-flow-fixtures.ts", ...args(path, path)],
      {
        cwd: root,
        encoding: "utf8",
        env: { PATH: process.env["PATH"], HOME: mkdtempSync(join(tmpdir(), "repo-atlas-home-")) },
      },
    );
    expect(run.status).toBe(2);
    expect(run.stderr).toContain(
      `NOT CHECKED  swe-prep.flow-producer.json: ${path} does not hold the pinned commit 086c99998ba6eec1353988cd88989cbe836fe6a0`,
    );
  }, 60_000);
});

describe("the diff, read on the committed swe-prep fixture", () => {
  interface Fixture {
    reference_narrative: { components: string[] };
    adapters: { probe_id: string; note?: string; verified_by_the_gate: { id: string; links: number }[] }[];
  }

  it("names the Flow that vanished and the one that moved, not every Flow after them", () => {
    const saved = committed<Fixture>("swe-prep.flow-producer.json");
    const now = structuredClone(saved);
    const routes = now.adapters.find((a) => a.probe_id === "flow-java-spring-http")!;
    routes.verified_by_the_gate = routes.verified_by_the_gate.filter(
      (flow) => flow.id !== "fl-http-languagecontroller-list-d2c95073",
    );
    routes.verified_by_the_gate.find((flow) => flow.id === "fl-http-attemptcontroller-submit-7633fd7a")!.links = 31;

    expect(diffFixture(saved, now).differences.map(formatDifference)).toEqual([
      [
        "  adapters[flow-java-spring-http].verified_by_the_gate[fl-http-attemptcontroller-submit-7633fd7a].links",
        "    - 32",
        "    + 31",
      ].join("\n"),
      [
        "  adapters[flow-java-spring-http].verified_by_the_gate[fl-http-languagecontroller-list-d2c95073]  (no longer produced)",
        "    - {",
        '    -   "id": "fl-http-languagecontroller-list-d2c95073",',
        '    -   "title": "GET /api/languages, browser to terminal",',
        '    -   "steps": 3,',
        '    -   "links": 2,',
        '    -   "narrative_depth": 3,',
        '    -   "archetype": "request_response",',
        '    -   "transport_links": 1',
        "    - }",
      ].join("\n"),
    ]);
  });

  it("reports a reordering once, as an order and not as changed rows", () => {
    const saved = committed<Fixture>("swe-prep.flow-producer.json");
    const now = structuredClone(saved);
    now.adapters.reverse();
    expect(diffFixture(saved, now).differences.map((d) => d.path)).toEqual(["adapters (order)"]);
  });

  it("skips only the fields named as hand-written, and only while nothing produces them", () => {
    const saved = committed<Fixture>("swe-prep.flow-producer.json");
    const now = structuredClone(saved);
    const noted = now.adapters.find((a) => a.probe_id === "flow-systemd-unit")!;
    delete noted.note;
    const path = "adapters[flow-systemd-unit].note";

    expect(diffFixture(saved, now).differences.map((d) => d.path)).toEqual([path]);
    expect(diffFixture(saved, now, ["adapters[*].note"])).toEqual({ differences: [], skipped: [path] });

    noted.note = "measured after all";
    expect(diffFixture(saved, now, ["adapters[*].note"]).differences.map((d) => d.path)).toEqual([path]);
  });
});
