// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { describe, expect, test, vi } from "vitest";
import { registerOwnMessageRenderer, sendOwnMessage, skillNameOf } from "../../src/shared/own-message.js";

const SKILL_BLOCK = '<skill name="fy-task-gate" location="/x/SKILL.md">\nbody\n</skill>';
// biome-ignore lint/suspicious/noControlCharactersInRegex: strips ANSI escape sequences from the rendered lines
const ANSI = /\x1b\[[0-9;]*m/g;

const theme = {
  fg: (_color: string, text: string) => text,
  bg: (_color: string, text: string) => text,
  bold: (text: string) => text,
};

type Renderer = (
  message: { content: unknown },
  options: { expanded: boolean; outputPad: number },
  theme: unknown,
) => { render: (width: number) => string[] } | undefined;

function registeredRenderer(): { type: string; render: Renderer } {
  const registerMessageRenderer = vi.fn();
  registerOwnMessageRenderer({ registerMessageRenderer } as unknown as Pick<ExtensionAPI, "registerMessageRenderer">);
  expect(registerMessageRenderer).toHaveBeenCalledTimes(1);
  const [type, render] = registerMessageRenderer.mock.calls[0] as [string, Renderer];
  return { type, render };
}

describe("sendOwnMessage", () => {
  test.each(["steer", "followUp"] as const)("sends a featyard custom message delivered as %s", (deliverAs) => {
    const sendMessage = vi.fn();
    sendOwnMessage({ sendMessage }, "the text", deliverAs);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith(
      { customType: "featyard", content: "the text", display: true },
      { deliverAs, triggerTurn: true },
    );
  });
});

describe("skillNameOf", () => {
  test("returns the name of a skill block", () => {
    expect(skillNameOf(SKILL_BLOCK)).toBe("fy-task-gate");
  });

  test("returns the name of a skill block followed by its arguments", () => {
    expect(skillNameOf(`${SKILL_BLOCK}\n\nargs`)).toBe("fy-task-gate");
  });

  test("returns null for plain text", () => {
    expect(skillNameOf("just a message")).toBeNull();
  });

  test("returns null when the block is not at the start of the text", () => {
    expect(skillNameOf(`preface\n${SKILL_BLOCK}`)).toBeNull();
  });
});

describe("registerOwnMessageRenderer", () => {
  test("registers a renderer for the featyard type", () => {
    expect(registeredRenderer().type).toBe("featyard");
  });

  test("leaves an expanded message to pi", () => {
    const { render } = registeredRenderer();
    expect(render({ content: SKILL_BLOCK }, { expanded: true, outputPad: 1 }, theme)).toBeUndefined();
  });

  test("leaves a message that is not a skill to pi", () => {
    const { render } = registeredRenderer();
    expect(render({ content: "just a message" }, { expanded: false, outputPad: 1 }, theme)).toBeUndefined();
  });

  test("draws a collapsed skill as one line that names it", () => {
    const { render } = registeredRenderer();
    const component = render({ content: SKILL_BLOCK }, { expanded: false, outputPad: 1 }, theme);
    if (!component) throw new Error("expected a component for a collapsed skill block");
    const text = component.render(80).join("\n").replace(ANSI, "");
    expect(text).toContain("[featyard]");
    expect(text).toContain("skill fy-task-gate");
    expect(text).toContain("(Ctrl+O to expand)");
  });

  test("reads the skill from the text parts of a content array", () => {
    const { render } = registeredRenderer();
    const content = [{ type: "text", text: SKILL_BLOCK }];
    const component = render({ content }, { expanded: false, outputPad: 1 }, theme);
    if (!component) throw new Error("expected a component for a collapsed skill block");
    expect(component.render(80).join("\n")).toContain("skill fy-task-gate");
  });
});
