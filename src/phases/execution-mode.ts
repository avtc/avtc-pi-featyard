// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * Execution mode applier — applies the settings-configured execution mode
 * when the plan phase completes.
 *
 * Reads `implementMode` from settings and advances to the implement
 * phase: creates a worktree if needed, then dispatches the fy-implement
 * skill in the current session (checkpoint / subagent / subagent-fork modes).
 *
 * No interactive dialog — the mode always comes from settings.
 *
 * All factory-coupled dependencies are injected via ExecutionModeDeps.
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { getSettings } from "../settings/settings-ui.js";
import { NO_AGENT_NAME, NO_FEATURE_STATE_OVERRIDE } from "../shared/workflow-refs.js";
import type { FeatureSession } from "../state/feature-session.js";
import { DEFAULT_DIR, type ExpandSkillCommandFn, type FeatureState, saveFeatureState } from "../state/feature-state.js";
import { schedulePostTurnFollowUp } from "../state/post-turn-dispatch.js";
import { FEATYARD_STATE_ENTRY_TYPE, persistState } from "../state/state-persistence.js";
import { NO_FEATURE_STATE, updateWidget } from "../ui/featyard-widget.js";

export interface ExecutionModeDeps {
  pi: ExtensionAPI;
  handler: FeatureSession;
  expandSkillCommand: ExpandSkillCommandFn;
  applyModelOverrideForPhase: (pi: ExtensionAPI, ctx: ExtensionContext, stage: string) => Promise<void>;
  resolveBaseBranch: (ctx: ExtensionContext) => Promise<string>;
  ensureWorktreeForExecution: (featureState: FeatureState, ctx: ExtensionContext) => Promise<FeatureState>;
}

export function createExecutionModeApplier(deps: ExecutionModeDeps) {
  const { pi, handler, expandSkillCommand, applyModelOverrideForPhase, resolveBaseBranch, ensureWorktreeForExecution } =
    deps;

  /**
   * Advance plan → implement: the phase, its model, and a worktree when the settings
   * want one. Returns whether the fy-implement skill may run — false with no workflow,
   * or when the worktree the settings want could not be made.
   */
  async function enterImplement(ctx: ExtensionContext): Promise<boolean> {
    const ws = handler.getWorkflowState();
    if (!ws) return false;

    handler.setCurrentPhase("implement");
    await applyModelOverrideForPhase(pi, ctx, "implement");
    persistState(pi, handler);
    updateWidget(handler, NO_FEATURE_STATE);

    const slug = handler.getActiveFeatureSlug();
    if (slug) {
      const featureState = handler.getActiveFeatureState();
      if (featureState) {
        const settings = getSettings();
        const worktreeMode = settings.branchPolicy === "worktree";
        if (worktreeMode) {
          await resolveBaseBranch(ctx);
        }
        const updated = await ensureWorktreeForExecution(featureState, ctx);
        if (updated.git.worktreePath) {
          saveFeatureState(updated, DEFAULT_DIR);
          // Mirror into the session log: resume reconstructs the active feature from
          // this tier, not the file, so worktreePath (set after the persistState above)
          // must reach appendEntry or path-rewriting interception breaks on resume.
          pi.appendEntry(FEATYARD_STATE_ENTRY_TYPE, handler.getFullState());
        } else if (worktreeMode) {
          // Worktree setup failed in worktree mode. Execution cannot fall back to the main
          // repo here (the implementer is dispatched into the worktree with path-rewriting
          // interception), and the failure was already notified + logged inside
          // ensureWorktreeForExecution. Halt: do NOT dispatch the fy-implement skill.
          return false;
        }
      }
    }
    return true;
  }

  /**
   * Apply the settings-configured execution mode: advance plan → implement and
   * dispatch the fy-implement skill in the current session.
   */
  async function applyExecutionMode(ctx: ExtensionContext): Promise<void> {
    if (!(await enterImplement(ctx))) return;
    schedulePostTurnFollowUp(expandSkillCommand("/skill:fy-implement", NO_FEATURE_STATE_OVERRIDE, NO_AGENT_NAME));
  }

  return { applyExecutionMode, enterImplement };
}
