import { treeContext } from "../../src/probes/registry.js";
import type { Harvest } from "../../src/harvest/types.js";
import type { ProbeContext } from "../../src/probes/types.js";

/**
 * A subject at one commit, without a harvest: the Flow adapters read nothing from
 * a harvest but the pinned SHA, and making a real one needs `gh` auth.
 */
export const pinnedContext = (clone: string, sha: string): ProbeContext =>
  treeContext({ subject: { sha } } as unknown as Harvest, clone);
