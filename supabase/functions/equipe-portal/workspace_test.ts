import assert from "node:assert/strict";
import { structuredAnswer } from "./assistant.ts";
import { validDrafts, workspaceSchema } from "./workspace.ts";
const owners = ["mine", "sam"];

Deno.test("workspace response requires only fields defined by the workspace schema", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (_, options) => {
    const schema = JSON.parse(String(options?.body)).text.format.schema;
    assert.deepEqual(schema.required, Object.keys(schema.properties));
    return Response.json({
      status: "completed",
      output: [{ type: "message", content: [{ type: "output_text", text: "{}" }] }],
    });
  };
  try {
    await structuredAnswer("fake", undefined, "workspace_answer", workspaceSchema(owners), {}, "test");
  } finally {
    globalThis.fetch = original;
  }
});
const task = {
  owner: "mine",
  list: "c-week",
  text: "Review the proposal",
  due: "2027-02-01",
  priority: 1,
  tags: ["ops"],
};
Deno.test("General chat validates personal and team drafts as a batch", () => {
  const team = { ...task, owner: "sam", list: "dr", priority: null, due: null, tags: [] };
  assert(validDrafts([], owners));
  assert(validDrafts([task, team], owners));
  for (
    const invalid of [
      { ...team, owner: "unknown" },
      { ...team, list: "l-week" },
      { ...task, list: "dr" },
      { ...task, due: "2027-02-29" },
      { ...task, text: "a\nb" },
      { ...task, priority: 4 },
      { ...task, tags: ["p1"] },
    ]
  ) {
    assert(!validDrafts([team, invalid], owners));
  }
  assert(!validDrafts([task, task], owners));
  assert(!validDrafts(Array.from({ length: 11 }, (_, i) => ({ ...task, text: "Task " + i })), owners));
});
Deno.test("General chat only offers answers, references and creation", () => {
  const schema = workspaceSchema(owners);
  assert.deepEqual(Object.keys(schema), ["answer", "sources", "create"]);
  assert.deepEqual(schema.create.items.properties.owner.enum, owners);
});
