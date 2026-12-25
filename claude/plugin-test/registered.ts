// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * What the engine tells of the plugin's extensions when it starts, as the
 * engine a spec plays says it: featyard, the todo list and the guardrail.
 *
 * The tools, the commands and the agent types have the names the real engine
 * registers; `claude/tests/specs-script.suite.ts` holds them to it. A role's
 * instructions are a line in their place: the specs read none of them.
 *
 * The module is data alone, so that a spec and a suite both load it.
 */

/** What a role's type and its twin are named apart by. */
export const TWIN = "--dispatch";

/** The tools a role's file names; a role that dispatches agents of its own has `Agent` too. */
const OWN_TOOLS = ["Read", "Bash", "PowerShell", "Glob", "Grep", "Write", "Edit"];
/** The todo list's tools: every role has them after its own. */
const TODO_TOOLS = ["todo_init", "todo_add", "todo_move", "todo_list", "todo_complete"].map(
  (tool) => `mcp__featyard__${tool}`,
);
const ROLE_TOOLS = [...OWN_TOOLS, ...TODO_TOOLS];
const LEAD_TOOLS = [...OWN_TOOLS, "Agent", ...TODO_TOOLS];
const ROLE_BODY = "(the role's instructions)";
const TWIN_DESCRIPTION = "Internal featyard dispatch type — do not select directly.";
const TWIN_BODY =
  "Your role instructions are the <agent-instructions> block at the start of your task. Follow them exactly.";
const HOST_MODEL = null;
const NO_HINT = null;

/** The roles: `leads` says whether the role dispatches agents of its own. */
export const ROLES = [
  {
    name: "fy-design-reviewer",
    description: "Design document review",
    leads: true,
  },
  {
    name: "fy-feature-verifier",
    description: "Verify full feature implementation against design and plan",
    leads: false,
  },
  {
    name: "fy-general-reviewer",
    description: "Generalist code reviewer covering all aspects",
    leads: false,
  },
  {
    name: "fy-guidelines-reviewer",
    description: "Project conventions review",
    leads: false,
  },
  {
    name: "fy-implementer",
    description: "Implement planned tasks test-first and commit tested state.",
    leads: true,
  },
  {
    name: "fy-performance-reviewer",
    description: "Performance review",
    leads: false,
  },
  {
    name: "fy-plan-reviewer",
    description: "Implementation plan review",
    leads: true,
  },
  {
    name: "fy-plan-verifier",
    description: "Verify an implementation plan against its design document",
    leads: false,
  },
  {
    name: "fy-quality-reviewer",
    description: "Code quality review",
    leads: false,
  },
  {
    name: "fy-requirements-reviewer",
    description: "Verify implementation matches the plan/spec",
    leads: false,
  },
  {
    name: "fy-researcher",
    description: "Deep code analysis agent",
    leads: true,
  },
  {
    name: "fy-security-reviewer",
    description: "Security-focused code review",
    leads: false,
  },
  {
    name: "fy-task-verifier",
    description: "Verify a single task's implementation against its spec",
    leads: false,
  },
  {
    name: "fy-testing-reviewer",
    description: "Test coverage and quality review",
    leads: false,
  },
];

export const TOOLS = [
  {
    name: "task_ready_advance",
    description:
      "`task_ready_advance` — Use this tool ONLY when instructed by fy-implement skill. Start a task, advance to the next, or — on the last task, with taskToActivate set to null — finish implementation. After implementing a task, call it to enter the per-task gate cycle (the extension dispatches the gates or advances). Pass the fixable issues you fixed this pass per gate (verifierIssuesFixed, reviewerIssuesFixed; omit if no gates ran). Track active task from existing task-plan document. Not related to todo tools or items.",
    inputSchema: {
      type: "object",
      properties: {
        verifierIssuesFixed: {
          type: "number",
          description:
            "Fixable issues you fixed this pass from the fy-task-verifier report (exclude false-positives and cannot-fix). Omit on START/entry.",
        },
        reviewerIssuesFixed: {
          type: "number",
          description:
            "Fixable issues you fixed this pass from the fy-general-reviewer report, plus issues you self-found and fixed (exclude false-positives and cannot-fix). Omit on START/entry.",
        },
        taskToActivate: {
          anyOf: [
            {
              type: "string",
            },
            {
              type: "null",
            },
          ],
          description:
            "The plan-task to activate (<task number + name>), or pass null on the last task to finish implementation.",
        },
      },
    },
  },
  {
    name: "phase_ready",
    description:
      "`phase_ready` — Workflow-stage tool for signaling phase completion. Only use when a skill prompt explicitly instructs it.",
    inputSchema: {
      type: "object",
      properties: {
        issuesFound: {
          type: "number",
          description:
            "Number of real issues found in this review iteration (fixed + cannot-fix, excluding false positives)",
        },
        cannotFix: {
          type: "number",
          description:
            "Number of issues marked cannot-fix in this review iteration (subset of issuesFound; sets the report warning level)",
        },
        falsePositives: {
          type: "number",
          description:
            "Number of findings dismissed as false-positive in this review iteration (excluded from issuesFound; surfaces in the review report)",
        },
      },
    },
  },
  {
    name: "add_to_backlog",
    description:
      "`add_to_backlog` — Add a new feature to the kanban board backlog. Use when decomposing a feature into smaller parts (after user confirmation), or when the user requests adding a new feature to the board. Returns the feature ID and slug for reference.",
    inputSchema: {
      type: "object",
      required: ["slug", "title", "description"],
      properties: {
        slug: {
          type: "string",
          description:
            "Unique slug for the feature (YYYY-MM-DD-<topic> format). Must match the design-doc/plan-doc filename pattern.",
        },
        title: {
          type: "string",
          maxLength: 200,
          description: "Short, descriptive title for the feature",
        },
        description: {
          type: "string",
          description:
            "Detailed feature description with all known context, requirements, and constraints. Include everything a future agent session would need to start working on this feature without any prior context — problem statement, proposed approach, key decisions, relevant code areas, and any user preferences discussed.",
        },
      },
    },
  },
  {
    name: "todo_init",
    description:
      "`todo_init` — Plan multi-stage work and stay on track in long sessions — completing an item surfaces the next one's details. Use once at the start (first item auto-starts as in_progress). If a plan already exists, new items are rejected: evolve it with todo_add / todo_complete. Pass items: [] to clear and start over.",
    inputSchema: {
      type: "object",
      required: ["items"],
      properties: {
        items: {
          type: "array",
          items: {
            type: "object",
            required: ["name", "details"],
            properties: {
              name: {
                type: "string",
                description: "Short title of the item (one line)",
              },
              details: {
                type: "string",
                description:
                  "Everything needed to resume after a context compact: goal, steps, acceptance criteria, and references (file paths, doc sections). Required — the list survives compaction, so an item without self-sufficient details can't be resumed.",
              },
            },
          },
          description: "Items for the new todo list",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "todo_add",
    description:
      "`todo_add` — Add items to the plan. Use parentId to decompose a task into tracked sub-steps (the parent becomes a folder). Use beforeId to insert before a specific item (e.g. before the in-progress item for priority); omit to append.",
    inputSchema: {
      type: "object",
      required: ["items"],
      properties: {
        items: {
          type: "array",
          items: {
            type: "object",
            required: ["name", "details"],
            properties: {
              name: {
                type: "string",
                description: "Short title of the item (one line)",
              },
              details: {
                type: "string",
                description:
                  "Everything needed to resume after a context compact: goal, steps, acceptance criteria, and references (file paths, doc sections). Required — the list survives compaction, so an item without self-sufficient details can't be resumed.",
              },
            },
          },
          description: "Items to add",
        },
        parentId: {
          type: "string",
          description:
            "Decompose an item into sub-steps that must be tracked and completed independently. The parent becomes a permanent 📁 folder — work its children, not the parent itself. Parent is considered done when all children are completed. Irreversible. When combined with beforeId, beforeId must be a direct child of parentId.",
        },
        beforeId: {
          type: "string",
          description:
            "Insert as sibling before this item (e.g. before the in-progress item to prioritize). Omit to append to the end (or end of the parent's children if parentId is set).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "todo_move",
    description:
      "`todo_move` — Move existing items to a new position so work can be done sequentially — move blockers before the items they block, or blocked items after their blockers. Use parentId to reparent items under another item (the parent becomes a folder); use beforeId to insert before a specific item; omit to append to the top level. Each item moves with its whole subtree.",
    inputSchema: {
      type: "object",
      required: ["ids"],
      properties: {
        ids: {
          type: "array",
          items: {
            type: "string",
          },
          description:
            "Item IDs to move. Each moves with its whole subtree (children come along), placed at the destination in the given order. Don't include both a parent and its own child — move the parent alone.",
        },
        parentId: {
          type: "string",
          description:
            "Reparent: moved items become children of this item, inserted after its existing children; the parent becomes a 📁 folder. When combined with beforeId, beforeId must be a direct child of parentId.",
        },
        beforeId: {
          type: "string",
          description:
            "Insert the moved items as siblings before this item (e.g. move blocked items after their blockers, or move blockers before blocked items). Omit to append to the top level (or after the parent's last child if parentId is set).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "todo_list",
    description: "`todo_list` — View todo items. Supports filtering by status, parent, or ID range.",
    inputSchema: {
      type: "object",
      properties: {
        status: {
          type: "string",
          enum: ["pending", "in_progress", "completed"],
          description:
            "Filter by status: pending (not started), in_progress (currently active — always exactly one), completed (done, includes decomposed containers).",
        },
        fromId: {
          type: "string",
          description: "Positional range in the flat list (includes nested children). Inclusive start.",
        },
        toId: {
          type: "string",
          description: "Positional range in the flat list (includes nested children). Exclusive end.",
        },
        parentId: {
          type: "string",
          description: "Direct children of this item",
        },
        details: {
          type: "boolean",
          description: "Include item details in output",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "todo_complete",
    description:
      "`todo_complete` — Mark item completed. Completing an item shows the next in_progress item's details and switches your attention in a way that you will not be able to recall what was on your mind, thus, before calling it, ensure you persist new planned work as todo items/sub-items; persist findings, decisions, and user Q&A to a file.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: {
          type: "string",
          description: 'Dotted ID of the item to complete (e.g. "1.1", "2")',
        },
      },
      additionalProperties: false,
    },
  },
];

export const COMMANDS = [
  {
    name: "fy:settings",
    hostName: "fy-settings",
    description: "Configure Featyard Settings",
    argumentHint: NO_HINT,
  },
  {
    name: "fy:next",
    hostName: "fy-next",
    description: "Complete current workflow stage and advance to next (skips if preconditions not met)",
    argumentHint: NO_HINT,
  },
  {
    name: "fy:resume",
    hostName: "fy-resume",
    description: "List active workflows and load the selected one into the current session",
    argumentHint: NO_HINT,
  },
  {
    name: "fy:archive-artifacts",
    hostName: "fy-archive-artifacts",
    description: "Archive artifacts older than <days> days (manual sweep). Usage: /fy-archive-artifacts <days>",
    argumentHint: NO_HINT,
  },
  {
    name: "fy:archive-designs",
    hostName: "fy-archive-designs",
    description:
      "Archive design docs older than <days> days (sweeps .featyard/designs and docs/featyard/designs). Usage: /fy-archive-designs <days>",
    argumentHint: NO_HINT,
  },
  {
    name: "fy:reset",
    hostName: "fy-reset",
    description: "Reset workflow tracker to fresh state for a new task",
    argumentHint: NO_HINT,
  },
  {
    name: "fy:auto-stop",
    hostName: "fy-auto-stop",
    description: "Stop the auto-agent and resume interactive control (detaches auto-agent, no skill re-dispatch)",
    argumentHint: NO_HINT,
  },
  {
    name: "fy:continue",
    hostName: "fy-continue",
    description:
      "Continue the workflow after a context compaction (optionally append a note, e.g. /fy-continue also check the tests)",
    argumentHint: NO_HINT,
  },
  {
    name: "fy:kanban",
    hostName: "fy-kanban",
    description: "Open kanban board in browser (starts HTTP server if needed)",
    argumentHint: NO_HINT,
  },
  {
    name: "fy:kanban-release",
    hostName: "fy-kanban-release",
    description: "Release a feature lock so others can pick it up",
    argumentHint: NO_HINT,
  },
  {
    name: "fy:auto-agent",
    hostName: "fy-auto-agent",
    description: "Start autonomous loop: picks from design and ready lanes",
    argumentHint: NO_HINT,
  },
  {
    name: "fy:auto-worker",
    hostName: "fy-auto-worker",
    description: "Start autonomous loop: picks from ready lane only",
    argumentHint: NO_HINT,
  },
  {
    name: "fy:auto-designer",
    hostName: "fy-auto-designer",
    description: "Start autonomous loop: picks from design lane only",
    argumentHint: NO_HINT,
  },
  {
    name: "fy:auto-pause",
    hostName: "fy-auto-pause",
    description: "Pause auto-loop (keeps current feature, heartbeat alive)",
    argumentHint: NO_HINT,
  },
  {
    name: "todo:settings",
    hostName: "todo-settings",
    description: "Configure Todo Settings",
    argumentHint: NO_HINT,
  },
  {
    name: "todo:list",
    hostName: "todo-list",
    description: "List todo items (optionally filtered by status)",
    argumentHint: NO_HINT,
  },
  {
    name: "todo:details",
    hostName: "todo-details",
    description: "Show a todo item's full details by id",
    argumentHint: NO_HINT,
  },
  {
    name: "parallel-work-guardrail:settings",
    hostName: "parallel-work-guardrail-settings",
    description: "Configure Parallel Work Guardrail Settings",
    argumentHint: NO_HINT,
  },
  {
    name: "subagent:settings",
    hostName: "subagent-settings",
    description: "Configure Subagent Settings",
    argumentHint: NO_HINT,
  },
];

/** Each role as the type the model is offered, and as its twin, which the model is not offered. */
export const AGENTS = ROLES.flatMap((role) => {
  const tools = role.leads ? LEAD_TOOLS : ROLE_TOOLS;
  return [
    { name: role.name, description: role.description, prompt: ROLE_BODY, tools, model: HOST_MODEL, isOffered: true },
    {
      name: `${role.name}${TWIN}`,
      description: TWIN_DESCRIPTION,
      prompt: TWIN_BODY,
      tools,
      model: HOST_MODEL,
      isOffered: false,
    },
  ];
});

export const REGISTERED = { tools: TOOLS, commands: COMMANDS, agents: AGENTS };
