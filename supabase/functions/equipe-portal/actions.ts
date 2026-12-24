import type postgres from "npm:postgres@3.4.5";
import { LISTS, ModelError, propose, validate } from "./assistant.ts";

export async function assistantAction(
  sql: postgres.Sql,
  body: Record<string, any>,
  admin: string,
  statuses: string[],
) {
  const result = (value: unknown, status = 200) =>
    Response.json(value, { status, headers: { "Access-Control-Allow-Origin": "*" } });
  const stale = () => result({ error: "stale" }, 409);
  const id = String(body.item_id), revision = String(body.revision);
  const turns = body.action === "apply_item"
    ? []
    : await sql`select id,instruction,proposal,created_at,applied_at,context_ids
    from equipe.ai_turns where item_id=${id} and admin_slug=${admin} order by created_at desc
    limit ${body.action === "ai_history" ? 100 : 12} offset ${
      body.action === "ai_history" ? Math.max(0, Number(body.offset) || 0) : 0
    }`;
  if (body.action === "ai_history") {
    const links = await sql`select case when source=${id} then target else source end as id,kind
      from equipe.ai_links where source=${id} or target=${id}`;
    return result({ turns, links });
  }
  const [item] =
    await sql`select person_slug,vault_text,title,title_local,status,shared,priority,tags,due::text,linked_id
    from equipe.items where id=${id} and xmin::text=${revision} and status<>'gone_from_vault'`;
  if (!item) return stale();
  const roster = await sql`select slug,name from equipe.people where not is_admin`;
  const owners = roster.map((p) => p.slug);
  if (body.action === "ask_item") {
    const instruction = String(body.instruction ?? "").trim();
    const ids = body.context_ids ?? [];
    if (
      !instruction || instruction.length > 3000 || !Array.isArray(ids) || ids.length > 5 || ids.includes(id)
    ) {
      return result({ error: "bad_instruction" }, 400);
    }
    const key = Deno.env.get("OPENAI_API_KEY");
    if (!key) return result({ error: "ai_unconfigured" }, 503);
    const related = ids.length
      ? await sql`select id,person_slug,vault_text,title,priority,tags,status,due::text
      from equipe.items where id in ${sql(ids)} and status<>'gone_from_vault'`
      : [];
    if (related.length !== ids.length) return stale();
    const updates =
      await sql`select author,body,status,created_at from equipe.updates where item_id=${id} order by created_at`;
    const previous = turns.reverse().map((t) => ({
      instruction: t.instruction,
      proposal: t.proposal,
      applied: !!t.applied_at,
    }));
    let edit;
    try {
      edit = await propose(key, Deno.env.get("OPENAI_MODEL"), instruction, {
        ...item,
        updates,
        previous,
        roster,
        related,
      }, statuses, owners, ids);
    } catch (error) {
      const reason = error instanceof ModelError ? error.message :
        error instanceof Error && error.name === "TimeoutError" ? "timeout" : "connection_or_format";
      return result({ error: "ai_failed", reason }, 502);
    }
    if (!validate(edit, statuses, item.shared, owners, ids, item.person_slug)) {
      return result({ error: "ai_failed", reason: "invalid_proposal" }, 502);
    }
    const [turn] =
      await sql`insert into equipe.ai_turns(item_id,admin_slug,instruction,proposal,revision,context_ids)
      values(${id},${admin},${instruction},${sql.json(edit)},${revision},${ids}) returning id`;
    return result({ edit, turn_id: turn.id });
  }
  if (!body.turn_id) return result({ error: "reload" }, 409);
  const saved = await sql.begin(async (tx) => {
    const [turn] = await tx`select proposal,context_ids from equipe.ai_turns where id=${body.turn_id}
      and item_id=${id} and revision=${revision} and admin_slug=${admin} and applied_at is null for update`;
    if (
      !turn || !validate(turn.proposal, statuses, item.shared, owners, turn.context_ids, item.person_slug)
    ) return false;
    const { title, status, priority, tags, due, reply, create, relate, reassign } = turn.proposal;
    const changeStatus = status !== null && status !== item.status;
    const [row] = await tx`update equipe.items set
      title=coalesce(${title}::text,title),
      title_local=case when ${title !== null} then null else title_local end,
      status=coalesce(${reassign ? "dropped" : status}::text,status),
      shared=shared and ${!reassign},
      ai_reassigned=${!!reassign},
      linked_id=case when ${!!reassign} then null else linked_id end,
      due=case when ${due !== null} then ${due || null}::date else due end,
      ai_vault_base=case when ${
      title !== null || due !== null || !!reassign
    } then coalesce(ai_vault_base,'{}'::jsonb) else ai_vault_base end,
      priority=case when ${priority !== null} then ${priority || null}::smallint else priority end,
      tags=coalesce(${tags}::text[],tags),
      meta_pending=meta_pending or ${priority !== null || tags !== null},
      report_unread=report_unread or (shared and ${
      changeStatus || title !== null || due !== null || !!reply
    }),
      jf_unread=jf_unread and ${!changeStatus && !reply},
      last_update_at=case when ${!!reply} then now() else last_update_at end,
      updated_at=now() where id=${id} and xmin::text=${revision} returning id`;
    if (!row) return false;
    if (changeStatus) {
      await tx`insert into equipe.updates(item_id,author,body,status) values(${id},'system',${
        "status:" + status
      },${status})`;
    }
    if (reply) await tx`insert into equipe.updates(item_id,author,body) values(${id},'jf',${reply})`;
    if (reassign) {
      if (item.linked_id) {
        await tx`update equipe.items set linked_id=null,updated_at=now() where id=${item.linked_id} and linked_id=${id}`;
      }
      create.push({
        owner: reassign,
        list: reassign === "mine" ? "c-week" : "dr",
        text: item.title || item.vault_text,
      });
    }
    for (const c of create) {
      const text = taskText(c.list, c.text);
      const [child] =
        await tx`insert into equipe.items(person_slug,vault_key,vault_text,priority,tags,due,ai_vault_base)
        values(${c.owner},${"new:" + c.list + ":" + crypto.randomUUID()},${text},${
          reassign ? item.priority : null
        },
          ${reassign ? item.tags : []},${reassign ? item.due : null},'{}') returning id`;
      await tx`insert into equipe.ai_links values(${id},${child.id},${reassign ? "reassigned" : "created"})`;
    }
    for (const ref of relate) {
      await tx`insert into equipe.ai_links values(${id},${ref},'related') on conflict do nothing`;
    }
    await tx`update equipe.ai_turns set applied_at=now() where id=${body.turn_id}`;
    return true;
  });
  return saved ? result({ ok: true }) : stale();
}

export function taskText(list: string, text: string) {
  return (list === "dr" ? "" : "[" + LISTS[list] + "] ") +
    text.replace(/^\[(Chlorum|Life|COS)\]\s*/, "").trim();
}
