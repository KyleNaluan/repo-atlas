/**
 * Re-measure the committed Flow-producer fixtures and fail if the code no longer
 * produces them.
 *
 * `test/run/parity.test.ts` asserts those fixtures as saved files, because the
 * subjects are not in this repository. That leaves a change to a probe or the gate
 * free to move the real numbers while the saved ones keep passing. This closes the
 * gap for whoever has the two clones:
 *
 *   npm run fixtures:check -- --swe-prep <clone> --data-science-agent <clone>
 *
 * Each clone is read at the commit its fixture is pinned to, through git objects,
 * so its checked-out branch and working tree do not matter. No network, no
 * credentials, no model. It only reads the fixtures: accepting a difference is an
 * edit a person makes.
 *
 * Exit 0: both match. 1: at least one differs. 2: at least one could not be
 * checked, which is never reported as a match.
 */
import { checkFlowFixtures } from "./flow-fixtures/check.js";

process.exitCode = await checkFlowFixtures(process.argv.slice(2));
