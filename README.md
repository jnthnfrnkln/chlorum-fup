# Chlorum follow-ups

A small portal where JF shares open to-dos with his direct reports and they post status updates.

- `index.html` contains the app and `valley.svg` illustrates the entry page (both served by GitHub Pages). Each person opens it with their personal link (`#k=<token>`); the token is kept in the browser.
- `supabase/functions/equipe-portal` is the API (a Supabase Edge Function). It checks the token and only returns the items JF has shared with that person.
- `supabase/schema.sql` is the database. All data lives in Supabase with row-level security on and no public policies; nothing about the items is stored in this repository.

Updates flow back into JF's vault and the Organizer through a scheduled Claude task.

## Home Screen and desktop installation

Open the personal link in Safari, wait for the workspace to load, then choose **Share → Add to Home Screen**. Keep **Open as Web App** enabled when offered. Open the new icon within 15 minutes. On iOS 17.2 and later, Safari can copy the temporary sign-in cookie into the installed app. If prompted, paste the personal link once. Desktop browsers use the same manifest and icons.

The manifest contains no credentials. The portal exchanges the one-time ticket for a separate 180-day device session. Rotating a personal link invalidates its device sessions. Apply `supabase/home-screen.sql` before deploying the portal function on a new database.

## JF’s daily plan

In **My to-dos**, choose **Today · 1–3–5**. Drag a task from the backlog or use **Plan today** to pick up to one critical, three important and five minor tasks. Choose **Unplan** to return a task to the backlog. Daily choices leave Organizer priorities and due dates unchanged.

Open the same personal admin link on each device. The portal saves daily choices in `equipe.daily_picks`. Today checks for changes when you return to it and every 30 seconds while visible and idle. Refresh pulls the latest list immediately. São Paulo midnight sets the day boundary on all devices. Completed picks leave the plan and unfinished picks keep their slots with an overdue label.

On first load each browser merges its old `chlorum_135` choices into available slots. Existing server choices and explicit removals take precedence. Extra open tasks remain in the backlog. After acknowledgement the browser keeps the original data as `chlorum_135_backup`.

For deployment, apply `supabase/daily-plan.sql` after the existing schema and sync role, deploy the updated `equipe-portal` function with its existing personal-link authentication settings, then publish the frontend. The old frontend can continue using the updated API during rollout.

## Ask AI

Choose **Ask AI · All lists** beside **Add item** to query the entire admin workspace, regardless of filters. Questions include personal and team items (including closed items), discussions, planning buckets, roster, and the last six general chat exchanges. Private item chats are separate. Open **Referenced tasks** to check answers against source items. This queries portal records only. It cannot read unrelated Obsidian notes or email.

For a new task, specify the owner, priority, date, and list as needed. **Create only** skips the workspace snapshot and history and sends just your request and roster to OpenAI. Inspect the proposed batch before confirming. Tasks start private and the original proposal can only be applied once. A general question never edits an existing task.

In the admin portal, choose **Ask AI** on a personal or team item. Ask a question, request edits, split the work into smaller tasks or attach up to five tasks for comparison. Ask to link attached tasks to keep a shortcut in both dialogs. Nothing changes on the task until you review the proposal and apply it.

- **Private history** saves successful prompts, answers, proposed edits and their application state per admin and item. The dialog shows the latest 100 with paging. Earlier requests made before the upgrade cannot be recovered. OpenAI receives the instruction, selected item and discussion, team names and slugs, the last 12 exchanges and attached task fields. The vault sync and teammates have no access to the private conversation.
- **Create or split** adds up to ten private tasks and links them back to the source. Splitting keeps the original open unless you request a status change. **Reassign** archives and unshares the original, detaches any mirrored status and makes a private open copy with priority, tags and due date. The old discussion stays on the original. Share the new task separately when ready.
- **Apply** uses the stored proposal and checks the item's revision inside a transaction. A confirmed reply posts as JF. If the item changed, refresh and ask again.

### Deployment

1. Apply `supabase/assistant.sql` and `supabase/workspace-ai.sql` after the existing sync role, assignment, daily plan and priority migrations. This adds private tables and Obsidian sync state.
2. Configure the Supabase Edge Function secret `OPENAI_API_KEY`. The default model is `gpt-6.1-terra` with low reasoning effort. An optional `OPENAI_MODEL` override must support Responses API structured outputs. Never put secrets in GitHub Pages.
3. Deploy the full `equipe-portal` function with existing personal-link authentication settings. Publish the frontend and reload previously open tabs.
4. The Windows task **Chlorum Portal Fields** runs daily at 08:35 São Paulo time while JF is signed in, with missed runs enabled. It uses the signed-in Supabase and Git CLIs and a dedicated LifeWiki checkout. The private repository contains the runner and tests alongside the morning sync helper. The task records its results in `%LOCALAPPDATA%\ChlorumPortalSync\sync.log`.

The existing weekday routine matches newly added tasks to checkboxes and handles tags, priority and completion. Once a task has a permanent key, the field runner writes indented **Portal title** and **Portal due** lines for managed tasks. Edit those fields in Obsidian to send changes back. Dates use YYYY-MM-DD and a blank due field clears the date. Leave the original checkbox wording and links intact. Conflicts need manual review. Reopening a completed item still requires unticking it in Obsidian.

Run `deno test supabase/functions/equipe-portal/assistant_test.ts` for offline tests.

### Independent Windows field sync

The optional restricted transport removes the daily job's dependence on a Supabase management login. It requires the updated Edge Function and the matching private LifeWiki runner. It does not replace the personal-link login, Claude's weekday job or the account required for deployments.

1. Keep the current runner installed until the new endpoint is verified. Install the private `vault_transport.py` in the Windows job directory outside both repositories. Run it as the scheduled Windows user. It creates the device key with Windows DPAPI and prints only its SHA-256 fingerprint. Never commit the device file.
2. Set the project's `VAULT_SYNC_SHA256` function secret to that fingerprint. Deploy the entire function retaining the portal's personal-link authentication configuration. Check that anonymous calls fail and the registered job can read `vault_fields`.
3. Activate the matching `portal_fields.py`, run the Windows task and confirm successful completion in the job log. Remove the fingerprint to revoke field access. A replacement Windows device or user needs a new key and fingerprint.

Only already matched, managed items are eligible. The sync can read matching metadata and acknowledge title and due date changes against an exact row revision. It cannot submit SQL, read messages or use admin actions with this key.
