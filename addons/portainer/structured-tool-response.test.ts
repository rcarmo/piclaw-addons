import { expect, test } from "bun:test";
import { readFileSync, rmSync } from "node:fs";

const pinnedOutputEnvironment = {
  PICLAW_TOOL_OUTPUT_STORE_BYTES: "4096",
  PICLAW_TOOL_OUTPUT_STORE_LINES: "40",
  PICLAW_TOOL_OUTPUT_PREVIEW_LINES: "8",
  PICLAW_TOOL_OUTPUT_PREVIEW_LINE_CHARS: "200",
} as const;
const originalOutputEnvironment = Object.fromEntries(
  Object.keys(pinnedOutputEnvironment).map((key) => [key, process.env[key]]),
);
const presentStructuredToolValue = await (async () => {
  try {
    for (const [key, value] of Object.entries(pinnedOutputEnvironment)) process.env[key] = value;
    return (await import("./compat/structured-tool-response.js")).presentStructuredToolValue;
  } finally {
    for (const [key, value] of Object.entries(originalOutputEnvironment)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
})();

test("structured output keeps small values inline", () => {
  const presented = presentStructuredToolValue("Request completed.", "Result", { ok: true }, "portainer-test");

  expect(presented.text).toBe('Request completed.\nResult:\n{\n  "ok": true\n}');
  expect(presented.stored_output).toBeUndefined();
});

test("oversized structured output points to its exact saved file", () => {
  const payload = Array.from({ length: 50 }, (_, index) => `${index}:${"x".repeat(256)}`).join("\n");
  const presented = presentStructuredToolValue("Request completed.", "Result", payload, "portainer-test");
  const saved = presented.stored_output;

  try {
    expect(saved).toBeDefined();
    expect(saved!.path).toStartWith(`${process.env.PICLAW_WORKSPACE!}/.piclaw/data/tool-output/`);
    expect(readFileSync(saved!.path, "utf8")).toBe(payload);
    expect(saved!.size_bytes).toBe(Buffer.byteLength(payload, "utf8"));
    expect(saved!.line_count).toBe(50);

    const preview = payload.split("\n").slice(0, 8).map((line) => `${line.slice(0, 200)}…`).join("\n");
    expect(saved!.summary).toBe(preview);
    expect(presented.text).toContain(`Preview:\n${preview}`);
    expect(presented.text).toContain("saved to a file");
    expect(presented.text).toContain(
      `Full payload saved at "${saved!.path}". If the read tool is available and permitted, use it with this exact path.`,
    );
    expect(presented.text).not.toContain("search_tool_output");
    expect(presented.text).not.toContain("tool-output:");
  } finally {
    if (saved?.path) rmSync(saved.path, { force: true });
  }
});
