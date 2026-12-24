import { propose, validate } from "./assistant.ts";
import assert from "node:assert/strict";

const edit = {
  create: [],
  relate: [],
  reassign: null,
  answer: "Review this.",
  status: "done",
  title: null,
  priority: 0,
  tags: [],
  due: "",
  reply: null,
};
const statuses = ["open", "done"];

Deno.test("only suggests known lists, distinct tasks and attached references", () => {
  const task = { owner: "mine", list: "c-week", text: "Follow up" };
  const valid = (change: Record<string, unknown>) =>
    validate({ ...edit, ...change }, statuses, true, ["mine", "team"], ["attached"], "mine");
  assert(valid({ create: [task], relate: ["attached"] }));
  assert(!valid({ create: [task, task] }));
  assert(!valid({ create: [{ ...task, list: "dr" }] }));
  assert(!valid({ create: [{ ...task, owner: "other", list: "dr" }] }));
  assert(!valid({ create: [{ ...task, text: "A\n- [ ] B" }] }));
  assert(!valid({ relate: ["missing"] }));
  const move = { status: null, priority: null, tags: null, due: null, reassign: "team" };
  assert(valid(move));
  assert(!valid({ ...move, reassign: "mine" }));
  assert(!valid({ ...move, reply: "hello" }));
});

Deno.test("validates edits and rejects replies on unshared items", () => {
  assert(validate(edit, statuses, false));
  assert(validate({ ...edit, reply: "Thanks", due: "2028-02-29" }, statuses, true));
  for (
    const change of [
      { shared: true },
      { reply: "Thanks" },
      { priority: 4 },
      { tags: ["p1"] },
      { status: "unknown" },
      { due: "2026-02-29" },
      { title: " " },
      { tags: ["ok", "ok"] },
    ]
  ) assert(!validate({ ...edit, ...change }, statuses, false));
});

Deno.test("sends the instruction and selected discussion and reads a structured proposal", async () => {
  const original = globalThis.fetch;
  let override: string | undefined;
  const item = { updates: [{ body: "Waiting on approval" }] };
  globalThis.fetch = async (_url, options) => {
    const body = JSON.parse(String(options?.body));
    assert.equal(body.store, false);
    assert.equal(body.model, override ?? "gpt-6.1-terra");
    assert.deepEqual(body.reasoning, override ? undefined : { effort: "low" });
    assert.deepEqual(JSON.parse(body.input), { instruction: "Close this", item });
    assert.equal(body.text.format.strict, true);
    return Response.json({
      status: "completed",
      output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(edit) }] }],
    });
  };
  try {
    assert.deepEqual(await propose("fake", override, "Close this", item, statuses), edit);
    override = "gpt-6-luna";
    assert.deepEqual(await propose("fake", override, "Close this", item, statuses), edit);
  } finally {
    globalThis.fetch = original;
  }
});
