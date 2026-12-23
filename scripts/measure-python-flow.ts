/**
 * Measure what the Python Flow producer yields on one subject, and print the
 * fixture `test/run/parity.test.ts` asserts (#52, D5).
 *
 * The Java producer is measured against a pinned subject with a regenerating
 * command, and #52's D5 pins BOTH Python subjects because they test different
 * halves: futures-trading-bot exercises the tracer, and data-science-agent
 * exercises the declared-pipeline adapter, which nothing else reaches. The cost is
 * one extra fixture and one extra clone; the alternative is that half the adapter
 * has no parity test.
 *
 * ftb is private, so its fixture is self-contained committed JSON and regenerating
 * it requires access - the same constraint the Java fixture already carries, since
 * that one needs a swe-prep clone.
 *
 *   npx tsx scripts/measure-python-flow.ts <clone> > test/fixtures/<name>.flow-producer.json
 *
 * Nothing here reaches a model or the network: it drives the real registered
 * adapters and the real gate over a local clone at its own HEAD.
 */
import { execFileSync } from "node:child_process";
import { measurePythonFlow } from "./flow-fixtures/python.js";
import { pinnedContext } from "./flow-fixtures/pinned.js";

const clone = process.argv[2];
if (clone === undefined) {
  console.error("usage: measure-python-flow <clone path>");
  process.exit(2);
}
const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: clone, encoding: "utf8" }).trim();
console.log(JSON.stringify(await measurePythonFlow(pinnedContext(clone, sha)), null, 2));
