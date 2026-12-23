// Equipe portal API. One POST endpoint; every call carries the viewer's
// personal link or device token. A token maps to one person; admins (JF) see all.
import postgres from "npm:postgres@3.4.5";
import { propose, validate } from "./assistant.ts";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 3 });
const newSecret = () => Array.from(crypto.getRandomValues(new Uint8Array(24)),
  b => b.toString(16).padStart(2, "0")).join("");

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const REPORT_STATUSES = ["in_progress", "blocked", "needs_jf", "done_proposed"];
const ADMIN_STATUSES = ["open", "in_progress", "blocked", "needs_jf", "done_proposed", "done", "dropped"];

async function itemsWithUpdates(where: any, admin: boolean) {
  const items = await where;
  if (!items.length) return [];
  const ids = items.map((i: any) => i.id);
  const ups = await sql`
    select id, item_id, author, body, status, summary_en, created_at
    from equipe.updates where item_id in ${sql(ids)} order by created_at`;
  const by: Record<string, unknown[]> = {};
  for (const u of ups) (by[u.item_id] ??= []).push(u);
  return items.map((i: any) => {
    const out: Record<string, unknown> = { ...i, updates: by[i.id] ?? [] };
    if (!admin) { delete out.vault_text; delete out.source_link; delete out.jf_unread; delete out.priority; delete out.tags; delete out.meta_pending; }
    return out;
  });
}

// Claude's morning sync: a separate key, injected by the sync session's network
// proxy as the x-sync-key header and stored here as the SYNC_KEY secret. It may
// run SQL, but only as the limited role equipe_sync (equipe tables, no tokens).
const SYNC_KEY = Deno.env.get("SYNC_KEY") ?? "";
function sameKey(a: string, b: string) {
  if (b.length < 32 || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  let body: Record<string, any>;
  try { body = await req.json(); } catch { return json({ error: "bad_json" }, 400); }

  const syncKey = req.headers.get("x-sync-key") ?? "";
  if (syncKey) {
    if (!sameKey(syncKey, SYNC_KEY)) return json({ error: "bad_sync_key" }, 401);
    if (body.action !== "sql" || typeof body.query !== "string" || !body.query.trim()) return json({ error: "bad_request" }, 400);
    try {
      const rows = await sql.begin(async (tx) => {
        await tx`set local role equipe_sync`;
        await tx`set local statement_timeout = '20s'`;
        return await tx.unsafe(body.query);
      });
      return json({ rows });
    } catch (e) {
      return json({ error: "sql", message: String((e as Error).message ?? e) }, 400);
    }
  }

  const action = String(body.action ?? "");
  if (action === "activate_device") {
    const ticket = String(body.ticket ?? "");
    if (!/^[0-9a-f]{48}$/.test(ticket)) return json({ error: "bad_ticket" }, 401);
    const device = "device_" + newSecret();
    // Atomically replace the single-use ticket, even if two apps race to redeem it.
    const [session] = await sql`
      update equipe.device_sessions s set pending=false,
        secret_hash=sha256(convert_to(${device},'UTF8')), expires_at=now()+interval '180 days'
      from equipe.people p where s.person_slug=p.slug and s.link_hash=sha256(convert_to(p.token,'UTF8'))
        and s.pending and s.expires_at>now() and s.secret_hash=sha256(convert_to(${ticket},'UTF8'))
      returning s.person_slug`;
    return session ? json({ device }) : json({ error: "bad_ticket" }, 401);
  }
  const token = String(body.token ?? "");
  if (!/^(device_)?[0-9a-f]{48}$/.test(token)) return json({ error: "bad_token" }, 401);
  const isDevice = token.startsWith("device_");
  const [me] = isDevice ? await sql`
    select p.slug, p.name, p.role, p.lang, p.is_admin from equipe.people p
    join equipe.device_sessions s on s.person_slug=p.slug
    where s.secret_hash=sha256(convert_to(${token},'UTF8')) and not s.pending
      and s.expires_at>now() and s.link_hash=sha256(convert_to(p.token,'UTF8'))`
    : await sql`select slug, name, role, lang, is_admin from equipe.people where token = ${token}`;
  if (!me) return json({ error: "bad_token" }, 401);
  await sql`update equipe.people set last_seen_at = now() where slug = ${me.slug}`;
  const admin = me.is_admin as boolean;

  try {
    // ---------- shared by both roles ----------
    if (action === "me") {
      let ticket;
      if (body.prepare_install === true && !isDevice) {
        ticket = newSecret();
        await sql`delete from equipe.device_sessions where expires_at<=now()`;
        await sql`insert into equipe.device_sessions(secret_hash,person_slug,link_hash)
          values (sha256(convert_to(${ticket},'UTF8')),${me.slug},sha256(convert_to(${token},'UTF8')))`;
      }
      return json({ me: { slug: me.slug, name: me.name, role: me.role, lang: me.lang, admin }, ticket });
    }

    // ---------- direct report ----------
    if (!admin) {
      if (action === "list") {
        const items = await itemsWithUpdates(sql`
          select id, title, title_local, status, due, shared_at, last_update_at, report_unread, created_at
          from equipe.items
          where person_slug = ${me.slug} and shared and status not in ('dropped','gone_from_vault')
          order by (status = 'done') asc, coalesce(last_update_at, shared_at) desc`, false);
        await sql`update equipe.items set report_unread = false where person_slug = ${me.slug} and shared and report_unread`;
        return json({ items });
      }
      if (action === "post") {
        const text = String(body.body ?? "").trim();
        const status = body.status ? String(body.status) : null;
        if (!text || text.length > 8000) return json({ error: "bad_body" }, 400);
        if (status && !REPORT_STATUSES.includes(status)) return json({ error: "bad_status" }, 400);
        const [it] = await sql`select id, status from equipe.items where id = ${String(body.item_id)}::uuid and person_slug = ${me.slug} and shared`;
        if (!it) return json({ error: "not_found" }, 404);
        if (it.status === "done") return json({ error: "closed" }, 409);
        await sql`insert into equipe.updates (item_id, author, body, status) values (${it.id}, 'report', ${text}, ${status})`;
        await sql`update equipe.items set last_update_at = now(), jf_unread = true, updated_at = now(),
                  status = coalesce(${status}, case when status = 'open' then 'in_progress' else status end)
                  where id = ${it.id}`;
        return json({ ok: true });
      }
      return json({ error: "unknown_action" }, 400);
    }

    // ---------- JF (admin) ----------
    if (action === "plan_check") {
      const [row] = await sql`
        select equipe.daily_plan() as plan, max(updated_at) as latest, count(*)::int as total
        from equipe.items where person_slug='mine' and status <> 'gone_from_vault'`;
      return json(row);
    }
    if (action === "plan_task" || action === "import_plan") {
      const importing = action === "import_plan";
      const changes = importing ? body.picks : [{ id: body.item_id, bucket: body.bucket }];
      if (!Array.isArray(changes) || changes.length > 9 || changes.some(p =>
        !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(p?.id) ||
        !(["Critical", "Important", "Minor"].includes(p.bucket) || (!importing && p.bucket === "")) ||
        (importing && !/^\d{4}-\d{2}-\d{2}$/.test(p.date))
      )) return json({ error: "bad_plan" }, 400);
      const [row] = await sql`select equipe.daily_plan(${sql.json(changes)}::jsonb, ${importing}) as plan`;
      return json(row.plan);
    }
    if (action === "admin_list") {
      const people = await sql`
        select p.slug, p.name, p.role, p.lang, p.email, p.last_seen_at,
          count(i.*) filter (where i.status not in ('done','dropped','gone_from_vault'))::int as open_count,
          count(i.*) filter (where i.shared and i.status not in ('done','dropped','gone_from_vault'))::int as shared_count,
          count(i.*) filter (where i.jf_unread)::int as unread_count
        from equipe.people p left join equipe.items i on i.person_slug = p.slug
        where not p.is_admin group by p.slug order by p.name`;
      const items = await itemsWithUpdates(sql`
        select id, person_slug, vault_text, source_link, title, title_local, shared, shared_at, status, due,
               last_update_at, jf_unread, created_at, updated_at, xmin::text as revision, priority, tags, meta_pending,
               (vault_key like 'new:%') as pending_add, linked_id
        from equipe.items where status not in ('gone_from_vault')
        order by jf_unread desc, shared desc, coalesce(last_update_at, created_at) desc`, true);
      const [row] = await sql`select equipe.daily_plan() as plan`;
      return json({ people, items, plan: row.plan });
    }
    if (action === "ask_item" || action === "apply_item") {
      const id = String(body.item_id), revision = String(body.revision);
      const [item] = await sql`
        select person_slug, vault_text, title, title_local, status, shared, priority, tags, due::text
        from equipe.items where id = ${id}::uuid and xmin::text = ${revision} and status <> 'gone_from_vault'`;
      if (!item) return json({ error: "stale" }, 409);
      if (action === "ask_item") {
        const instruction = String(body.instruction ?? "").trim();
        if (!instruction || instruction.length > 3000) return json({ error: "bad_instruction" }, 400);
        const key = Deno.env.get("OPENAI_API_KEY");
        if (!key) return json({ error: "ai_unconfigured" }, 503);
        const updates = await sql`select author, body, status, created_at from equipe.updates
          where item_id = ${id}::uuid order by created_at`;
        try {
          const edit = await propose(key, Deno.env.get("OPENAI_MODEL"),
            instruction, { ...item, updates }, ADMIN_STATUSES);
          if (validate(edit, ADMIN_STATUSES, item.shared)) return json({ edit });
        } catch { /* Keep model responses and discussion content out of logs. */ }
        return json({ error: "ai_failed" }, 502);
      }
      const edit = body.edit;
      if (!validate(edit, ADMIN_STATUSES, item.shared)) return json({ error: "bad_edit" }, 400);
      const { title, status, priority, tags, due, reply } = edit;
      const changeStatus = status !== null && status !== item.status;
      const saved = await sql.begin(async tx => {
        const [row] = await tx`update equipe.items set
          title = coalesce(${title}::text,title),
          title_local = case when ${title !== null} then null else title_local end,
          status = coalesce(${status}::text,status),
          due = case when ${due !== null} then ${due || null}::date else due end,
          priority = case when ${priority !== null} then ${priority || null}::smallint else priority end,
          tags = coalesce(${tags}::text[],tags),
          meta_pending = meta_pending or ${priority !== null || tags !== null},
          report_unread = report_unread or (shared and ${changeStatus || title !== null || due !== null || !!reply}),
          jf_unread = jf_unread and ${!changeStatus && !reply},
          last_update_at = case when ${!!reply} then now() else last_update_at end,
          updated_at = now()
          where id = ${id}::uuid and xmin::text = ${revision} returning id`;
        if (!row) return false;
        if (changeStatus) await tx`insert into equipe.updates (item_id,author,body,status)
          values (${id},'system',${"status:" + status},${status})`;
        if (reply) await tx`insert into equipe.updates (item_id,author,body) values (${id},'jf',${reply})`;
        return true;
      });
      return saved ? json({ ok: true }) : json({ error: "stale" }, 409);
    }
    if (action === "share") {
      const shared = !!body.shared;
      const title = body.title == null ? null : String(body.title).trim().slice(0, 2000);
      const [it] = await sql`
        update equipe.items set
          shared_at = case when ${shared} and not shared then now() else shared_at end,
          report_unread = case when ${shared} and not shared then true else report_unread end,
          title_local = case when ${title}::text is not null and ${title}::text <> coalesce(title, vault_text) then null else title_local end,
          title = coalesce(nullif(${title}::text, ''), title, vault_text),
          shared = ${shared},
          updated_at = now()
        where id = ${String(body.item_id)}::uuid returning id, shared`;
      if (!it) return json({ error: "not_found" }, 404);
      return json({ ok: true, item: it });
    }
    if (action === "reply") {
      const text = String(body.body ?? "").trim();
      const status = body.status ? String(body.status) : null;
      if (!text || text.length > 8000) return json({ error: "bad_body" }, 400);
      if (status && !ADMIN_STATUSES.includes(status)) return json({ error: "bad_status" }, 400);
      const [it] = await sql`select id from equipe.items where id = ${String(body.item_id)}::uuid`;
      if (!it) return json({ error: "not_found" }, 404);
      await sql`insert into equipe.updates (item_id, author, body, status) values (${it.id}, 'jf', ${text}, ${status})`;
      await sql`update equipe.items set last_update_at = now(), report_unread = true, jf_unread = false, updated_at = now(),
                status = coalesce(${status}, status) where id = ${it.id}`;
      return json({ ok: true });
    }
    if (action === "set_status") {
      const status = String(body.status ?? "");
      if (!ADMIN_STATUSES.includes(status)) return json({ error: "bad_status" }, 400);
      const [it] = await sql`update equipe.items set status = ${status}, updated_at = now(), report_unread = true, jf_unread = false
                             where id = ${String(body.item_id)}::uuid returning id`;
      if (!it) return json({ error: "not_found" }, 404);
      await sql`insert into equipe.updates (item_id, author, body, status) values (${it.id}, 'system', ${"status:" + status}, ${status})`;
      return json({ ok: true });
    }
    if (action === "import") {
      // Upsert open to-dos from the vault: [{slug, text, link}]. Used by Claude's sync.
      const rows = Array.isArray(body.items) ? body.items.slice(0, 2000) : [];
      let added = 0;
      for (const r of rows) {
        const res = await sql`
          insert into equipe.items (person_slug, vault_key, vault_text, source_link)
          values (${String(r.slug)}, md5(${String(r.slug)} || '|' || ${String(r.text)}), ${String(r.text)}, ${r.link ?? null})
          on conflict (vault_key) do nothing returning id`;
        added += res.length;
      }
      return json({ ok: true, added });
    }
    if (action === "export") {
      // Full copy for moving the portal to another project (admin only).
      const people = await sql`select slug, name, role, email, lang, is_admin, token, created_at from equipe.people`;
      const items = await sql`select * from equipe.items`;
      const updates = await sql`select * from equipe.updates`;
      return json({ people, items, updates });
    }
    if (action === "link") {
      const [p] = await sql`select token from equipe.people where slug = ${String(body.slug ?? "")} and not is_admin`;
      if (!p) return json({ error: "not_found" }, 404);
      return json({ token: p.token });
    }
    if (action === "set_meta") {
      // Priority (1-3 or null) and tags; the morning sync writes them into the vault line.
      const pr = body.priority == null || body.priority === "" ? null : Number(body.priority);
      if (pr !== null && ![1, 2, 3].includes(pr)) return json({ error: "bad_priority" }, 400);
      const raw: unknown[] = Array.isArray(body.tags) ? body.tags.slice(0, 20) : [];
      const tags = [...new Set(raw.map((t) => String(t).trim().replace(/^#+/, "").toLowerCase().replace(/[^\p{L}\p{N}_\/-]+/gu, "-").replace(/^-+|-+$/g, ""))
        .filter((t) => /^[a-z]/.test(t) && !/^p[1-3]$/.test(t) && t.length <= 40))];
      const [it] = await sql`update equipe.items set priority = ${pr}, tags = ${tags}, meta_pending = true, updated_at = now()
                             where id = ${String(body.item_id)}::uuid returning id, priority, tags`;
      if (!it) return json({ error: "not_found" }, 404);
      return json({ ok: true, item: it });
    }
    if (action === "add_item") {
      // A new to-do typed in the portal. It gets a temporary key; the morning sync
      // writes it into the right vault note and swaps in the real key.
      const slug = String(body.slug ?? "");
      const text = String(body.text ?? "").replace(/\s+/g, " ").replace(/\*\*/g, "").trim();
      if (!text || text.length > 1000) return json({ error: "bad_text" }, 400);
      const [p] = await sql`select slug from equipe.people where slug = ${slug} and not is_admin`;
      if (!p) return json({ error: "not_found" }, 404);
      const LISTS: Record<string, string> = { "c-now": "Chlorum", "c-week": "Chlorum", "c-next": "Chlorum",
        "l-now": "Life", "l-week": "Life", "l-next": "Life", "cos": "COS" };
      const target = slug === "mine" ? String(body.target ?? "c-week") : "dr";
      if (slug === "mine" && !LISTS[target]) return json({ error: "bad_target" }, 400);
      const status = String(body.status ?? "open");
      if (!["open", "in_progress", "blocked", "needs_jf"].includes(status)) return json({ error: "bad_status" }, 400);
      const pr = body.priority == null || body.priority === "" ? null : Number(body.priority);
      if (pr !== null && ![1, 2, 3].includes(pr)) return json({ error: "bad_priority" }, 400);
      const raw: unknown[] = Array.isArray(body.tags) ? body.tags.slice(0, 20) : [];
      const tags = [...new Set(raw.map((t) => String(t).trim().replace(/^#+/, "").toLowerCase().replace(/[^\p{L}\p{N}_\/-]+/gu, "-").replace(/^-+|-+$/g, ""))
        .filter((t) => /^[a-z]/.test(t) && !/^p[1-3]$/.test(t) && t.length <= 40))];
      const shown = slug === "mine" ? `[${LISTS[target]}] ${text}` : text;
      const [it] = await sql`
        insert into equipe.items (person_slug, vault_key, vault_text, status, priority, tags, meta_pending)
        values (${slug}, ${"new:" + target + ":" + crypto.randomUUID()}, ${shown}, ${status}, ${pr}, ${tags}, false)
        returning id`;
      return json({ ok: true, item: it });
    }
    if (action === "assign") {
      // Hand one of JF's own to-dos to a teammate: a linked copy on their list
      // (status kept in step by a trigger; the morning sync writes it into their note).
      const [m] = await sql`select i.id, i.person_slug, i.vault_text, i.status, i.priority, i.tags, i.linked_id, l.status as linked_status
                            from equipe.items i left join equipe.items l on l.id = i.linked_id
                            where i.id = ${String(body.item_id)}::uuid`;
      if (!m || m.person_slug !== "mine") return json({ error: "not_found" }, 404);
      if (m.linked_id && !["dropped", "gone_from_vault"].includes(m.linked_status)) return json({ error: "already_assigned" }, 409);
      const slug = String(body.slug ?? "");
      const [p] = await sql`select slug from equipe.people where slug = ${slug} and slug <> 'mine' and not is_admin`;
      if (!p) return json({ error: "not_found" }, 404);
      const text = String(body.text ?? "").replace(/\s+/g, " ").replace(/\*\*/g, "").trim()
        || String(m.vault_text).replace(/^\[(Chlorum|Life|COS)\]\s*/, "").slice(0, 300);
      if (text.length > 1000) return json({ error: "bad_text" }, 400);
      const share = !!body.share;
      const status = ["in_progress", "blocked", "needs_jf", "done_proposed"].includes(m.status) ? m.status : "open";
      const [c] = await sql`
        insert into equipe.items (person_slug, vault_key, vault_text, status, priority, tags, meta_pending, linked_id,
                                  shared, shared_at, report_unread, title)
        values (${slug}, ${"new:dr:" + crypto.randomUUID()}, ${text}, ${status}, ${m.priority}, ${m.tags ?? []}, false, ${m.id},
                ${share}, ${share ? new Date().toISOString() : null}, ${share}, ${share ? text : null})
        returning id`;
      await sql`update equipe.items set linked_id = ${c.id}, updated_at = now() where id = ${m.id}`;
      return json({ ok: true, item: c });
    }
    if (action === "mark_read") {
      await sql`update equipe.items set jf_unread = false where id = ${String(body.item_id)}::uuid`;
      return json({ ok: true });
    }
    return json({ error: "unknown_action" }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: "server" }, 500);
  }
});
