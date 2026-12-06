import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("provider control", () => {
  it("sits with the model in Settings, not under Audio and advanced", () => {
    // Provider changes the model list and the price, so hiding it made Oxen vs VideoRouter unreachable in practice.
    const composer = readFileSync(new URL("../src/components/Composer.tsx", import.meta.url), "utf8");
    const provider = composer.indexOf('aria-label="Provider"');
    const model = composer.indexOf("<ModelMenu");
    const advanced = composer.indexOf("Audio and advanced\n");
    expect(provider).toBeGreaterThan(-1);
    expect(provider).toBeLessThan(model);
    expect(provider).toBeLessThan(advanced);
  });
});
