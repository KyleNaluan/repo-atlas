/**
 * What the Java, TypeScript and systemd Flow adapters yield on swe-prep at one
 * commit (#35), in the shape `test/fixtures/swe-prep.flow-producer.json` is
 * committed in.
 *
 * That fixture is a measurement with commentary: a person wrote notes beside the
 * numbers. This produces every field the code can establish and none of the
 * commentary, and `HAND_WRITTEN` names the difference. A saved field that is in
 * neither place is reported as drift, so nothing in the fixture goes unchecked
 * without being named here.
 */
import { gate, type GatedCandidate } from "../../src/gate/gate.js";
import { mainEntries, messageEntries, scheduledEntries } from "../../src/probes/flow/entries.js";
import { clientIndex } from "../../src/probes/flow/http-client.js";
import { lineageBranches, lineageHubs } from "../../src/probes/flow/lineage.js";
import { javaIndex } from "../../src/probes/flow/symbols.js";
import { declaredMains, resolveUnits } from "../../src/probes/flow/unit.js";
import { PROBES, runProbes } from "../../src/probes/registry.js";
import type { Candidate, ProbeContext } from "../../src/probes/types.js";
import { flowArchetype } from "../../src/rank/flow.js";
import { narrativeDepth } from "../../src/render/diagram.js";
import type { FlowNode } from "../../src/schema/types.js";

/** The two stories #35 exists to recover. Which ones they are is a choice, not a measurement. */
const REFERENCE_ROUTE = "POST /api/attempts/{}/submissions";
const REFERENCE_RECORD = "SubmissionRepository";

export const HAND_WRITTEN: readonly string[] = [
  "note",
  "regenerate",
  "reference_narrative.what",
  "reference_narrative.phase",
  "lineage_narrative.what",
  "lineage_narrative.phase",
  "typescript_client.what",
  "adapters[*].note",
  "entry_adapters.what",
  "entry_adapters.note",
  // A comparison with the release before the entry adapters existed, which no
  // reading of the subject at one commit can establish.
  "entry_adapters.reference_flows_unchanged",
];

interface Gated {
  candidate: Candidate;
  flow: FlowNode;
  result: GatedCandidate;
}

const reasonKind = (candidate: Candidate): string | undefined => candidate.absent_reason?.split(":")[0];

const outcomeOf = ({ candidate, result }: Gated): string =>
  result.verdict === "confirmed" ? "verified" : (reasonKind(candidate) ?? result.finding);

const shapeOf = (flow: FlowNode) => ({
  steps: flow.steps.length,
  links: flow.links?.length ?? 0,
  narrative_depth: narrativeDepth(flow),
  archetype: flowArchetype(flow),
});

const transportLinks = (flow: FlowNode): number =>
  (flow.links ?? []).filter((link) => link.relation === "transport").length;

const adapterRow = (probe_id: string, gated: Gated[]) => {
  const cut: Record<string, number> = {};
  const overturned: string[] = [];
  for (const { candidate, flow, result } of gated) {
    if (result.verdict === "confirmed") continue;
    const kind = reasonKind(candidate);
    if (kind === undefined) overturned.push(`${flow.title}: ${result.finding}`);
    else cut[kind] = (cut[kind] ?? 0) + 1;
  }
  return {
    probe_id,
    status: "ran",
    entries: gated.length,
    verified_by_the_gate: gated
      .filter(({ result }) => result.verdict === "confirmed")
      .map(({ flow }) => ({
        id: flow.id,
        title: flow.title,
        ...shapeOf(flow),
        ...(transportLinks(flow) === 0 ? {} : { transport_links: transportLinks(flow) }),
      })),
    cut_by_reason: cut,
    // The committed fixture has no slot for a producer/gate disagreement because
    // it never had one, so the first one arrives as a new field.
    ...(overturned.length === 0 ? {} : { overturned_by_the_gate: overturned }),
  };
};

export const measureSwePrepFlow = async (ctx: ProbeContext) => {
  // Excluded by language rather than listed by name, so an adapter registered
  // later shows up as drift instead of going unmeasured.
  const probes = PROBES.filter((p) => p.id.startsWith("flow-") && !p.id.startsWith("flow-python"));
  const { outcomes, idCollisions, findingCollisions } = await runProbes(ctx, probes);
  const collisions = [...idCollisions.map((c) => c.id), ...findingCollisions.map((c) => c.title)];
  if (collisions.length > 0) {
    throw new Error(`the probes minted duplicate candidates: ${collisions.join(", ")}`);
  }

  const gatedBy = new Map<string, Gated[]>();
  const adapters = outcomes.map((outcome) => {
    if (outcome.status !== "ran") return outcome;
    const results = gate(ctx, outcome.candidates);
    const gated = outcome.candidates.map((candidate, i) => ({
      candidate,
      flow: candidate.node as FlowNode,
      result: results[i]!,
    }));
    gatedBy.set(outcome.probe_id, gated);
    return adapterRow(outcome.probe_id, gated);
  });
  const routes = gatedBy.get("flow-java-spring-http") ?? [];
  const records = gatedBy.get("flow-java-shared-state") ?? [];

  const index = await javaIndex(ctx);
  const client = clientIndex(ctx);
  const units = resolveUnits(ctx.paths, ctx.read, declaredMains(index, mainEntries(index)));
  const execs = [...units.launches, ...units.gaps].flatMap(({ exec }) => (exec === null ? [] : [exec.command]));

  const reference = routes.find(({ flow }) => flow.title.startsWith(`${REFERENCE_ROUTE}, `));
  // A drawn record story is titled "<record>: ..." and one cut as a whole
  // "<record>, ..."; "<record> read by ..." is a single refused reader.
  const lineage = records.find(({ flow }) =>
    [`${REFERENCE_RECORD}: `, `${REFERENCE_RECORD}, `].some((prefix) => flow.title.startsWith(prefix)),
  );
  const hub = lineageHubs(index).find((type) => type.name === REFERENCE_RECORD);
  const derivationNames = new Set(
    hub === undefined
      ? []
      : lineageBranches(index, hub).branches.flatMap((branch) =>
          branch.derivations.map((key) => branch.landmarks.get(key)!.type.name),
        ),
  );
  /** A cut story has no shape to report: only which candidate it was, and why it was cut. */
  const narrative = (found: Gated | undefined, details: (story: Gated) => object): object =>
    found === undefined
      ? { outcome: "no_candidate" }
      : {
          candidate_id: found.flow.id,
          outcome: outcomeOf(found),
          ...(found.result.verdict === "confirmed" ? { ...shapeOf(found.flow), ...details(found) } : {}),
        };
  const nameOf = (flow: FlowNode, id: string): string => flow.steps.find((step) => step.id === id)?.node ?? id;

  return {
    subject_sha: ctx.sha,
    reference_narrative: {
      route: REFERENCE_ROUTE,
      ...narrative(reference, ({ flow }) => ({
        transport_links: transportLinks(flow),
        components: flow.steps.map((step) => step.node),
      })),
    },
    lineage_narrative: {
      record: REFERENCE_RECORD,
      ...narrative(lineage, ({ flow, candidate }) => ({
        branches: (flow.links ?? [])
          .filter((link) => link.relation === "read" && nameOf(flow, link.from) === REFERENCE_RECORD)
          .map((link) => ({ to: nameOf(flow, link.to), label: link.label, cited_spans: link.evidence.length })),
        derivations: flow.steps.map((step) => step.node).filter((node) => derivationNames.has(node)),
        closed_negative_claims: (candidate.flow_claims ?? []).filter((claim) => claim.expect === "absent").length,
        caption: flow.caption,
      })),
    },
    typescript_client: {
      modules_scanned: client.paths.length,
      fetch_clients_closed_by_the_subject: client.wrappers.map((w) => `${w.path}#${w.name}`),
      call_sites_resolved: client.calls.length,
      call_sites_cut: client.gaps.length,
      routes_with_a_verified_caller: routes.filter(
        ({ flow, result }) => result.verdict === "confirmed" && transportLinks(flow) > 0,
      ).length,
    },
    adapters,
    entry_adapters: {
      spring_scheduled_annotations: scheduledEntries(index).length,
      spring_listener_annotations: messageEntries(index).length,
      systemd_unit_files: units.units,
      units_stitched_to_a_subject_main: units.launches.length,
      exec_start_read: execs.join("\n"),
    },
  };
};
