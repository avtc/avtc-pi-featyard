// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import {
  invalidateConfigCacheIfChanged,
  loadFeatyardConfig,
  resetFeatyardConfig,
} from "../../src/settings/settings-ui.js";

/**
 * A host other than pi keeps the model config in its own files and names them through
 * PI_FY_CONFIG_GLOBAL_PATH (absolute) and PI_FY_CONFIG_PROJECT_PATH (relative to the working directory).
 */
describe("FeatyardConfig host config paths", () => {
  let tmpDir: string;
  let projectDir: string;
  let hostGlobalFile: string;

  const section = (model: string): Record<string, unknown> => ({ "avtc-pi-featyard": { "default-model": model } });
  const writeJson = (file: string, data: Record<string, unknown>): void => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data));
  };

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fy-config-paths-"));
    projectDir = path.join(tmpDir, "project");
    hostGlobalFile = path.join(tmpDir, "host", "bridge", "settings.json");
    fs.mkdirSync(projectDir, { recursive: true });
    resetFeatyardConfig();
  });

  afterEach(() => {
    delete process.env.PI_FY_CONFIG_GLOBAL_PATH;
    delete process.env.PI_FY_CONFIG_PROJECT_PATH;
    resetFeatyardConfig();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test("the host global file is read when the default directory is requested", () => {
    writeJson(hostGlobalFile, section("host/global-model"));
    process.env.PI_FY_CONFIG_GLOBAL_PATH = hostGlobalFile;
    expect(loadFeatyardConfig(null, null)["default-model"]).toBe("host/global-model");
  });

  test("an explicit global directory wins over the host global file", () => {
    const explicitDir = path.join(tmpDir, "explicit");
    writeJson(path.join(explicitDir, "agent", "settings.json"), section("explicit/model"));
    writeJson(hostGlobalFile, section("host/global-model"));
    process.env.PI_FY_CONFIG_GLOBAL_PATH = hostGlobalFile;
    expect(loadFeatyardConfig(explicitDir, null)["default-model"]).toBe("explicit/model");
  });

  test("the host project file replaces the pi project file", () => {
    writeJson(path.join(projectDir, ".pi", "settings.json"), section("pi/project-model"));
    writeJson(path.join(projectDir, ".host", "bridge", "settings.json"), section("host/project-model"));
    process.env.PI_FY_CONFIG_GLOBAL_PATH = hostGlobalFile;
    process.env.PI_FY_CONFIG_PROJECT_PATH = path.join(".host", "bridge", "settings.json");
    expect(loadFeatyardConfig(null, projectDir)["default-model"]).toBe("host/project-model");
  });

  test("without the variables the pi project file is read", () => {
    const emptyGlobalDir = path.join(tmpDir, "empty-global");
    writeJson(path.join(projectDir, ".pi", "settings.json"), section("pi/project-model"));
    expect(loadFeatyardConfig(emptyGlobalDir, projectDir)["default-model"]).toBe("pi/project-model");
  });

  test("a missing host file yields the empty config", () => {
    process.env.PI_FY_CONFIG_GLOBAL_PATH = hostGlobalFile;
    expect(loadFeatyardConfig(null, null)["default-model"]).toBeNull();
  });

  test("a change in the host file invalidates the cached config", () => {
    writeJson(hostGlobalFile, section("host/first"));
    process.env.PI_FY_CONFIG_GLOBAL_PATH = hostGlobalFile;
    expect(loadFeatyardConfig(null, null)["default-model"]).toBe("host/first");
    writeJson(hostGlobalFile, section("host/second"));
    invalidateConfigCacheIfChanged(null, null);
    expect(loadFeatyardConfig(null, null)["default-model"]).toBe("host/second");
  });
});
