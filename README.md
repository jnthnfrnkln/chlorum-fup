# Chlorum follow-ups

A small portal where JF shares open to-dos with his direct reports and they post status updates.

- `index.html` contains the app and `valley.svg` illustrates the entry page (both served by GitHub Pages). Each person opens it with their personal link (`#k=<token>`); the token is kept in the browser.
- `supabase/functions/equipe-portal` is the API (a Supabase Edge Function). It checks the token and only returns the items JF has shared with that person.
- `supabase/schema.sql` is the database. All data lives in Supabase with row-level security on and no public policies; nothing about the items is stored in this repository.

Updates flow back into JF's vault and the Organizer through a scheduled Claude task.

## JF’s daily plan

In **My to-dos**, choose **Today · 1–3–5**. Drag a task from the backlog or use **Plan today** to pick up to one critical, three important and five minor tasks. Choose **Unplan** to return a task to the backlog. Daily choices leave Organizer priorities and due dates unchanged.

The browser stores only the plan’s task IDs, groups and dates in local storage under `chlorum_135`. Use the same browser profile to keep the plan. Checking an item off updates the real task through the existing status API. At local midnight completed picks leave the plan, and unfinished picks keep their slots with an overdue label.
