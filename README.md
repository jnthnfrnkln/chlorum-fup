# Chlorum follow-ups

A small portal where JF shares open to-dos with his direct reports and they post status updates.

- `index.html` contains the app and `valley.svg` illustrates the entry page (both served by GitHub Pages). Each person opens it with their personal link (`#k=<token>`); the token is kept in the browser.
- `supabase/functions/equipe-portal` is the API (a Supabase Edge Function). It checks the token and only returns the items JF has shared with that person.
- `supabase/schema.sql` is the database. All data lives in Supabase with row-level security on and no public policies; nothing about the items is stored in this repository.

Updates flow back into JF's vault and the Organizer through a scheduled Claude task.

## JF’s daily plan

In **My to-dos**, choose **Today · 1–3–5**. Drag a task from the backlog or use **Plan today** to pick up to one critical, three important and five minor tasks. Choose **Unplan** to return a task to the backlog. Daily choices leave Organizer priorities and due dates unchanged.

Open the same personal admin link on each device. The portal saves daily choices in `equipe.daily_picks`. Today checks for changes when you return to it and every 30 seconds while visible and idle. Refresh pulls the latest list immediately. São Paulo midnight sets the day boundary on all devices. Completed picks leave the plan and unfinished picks keep their slots with an overdue label.

On first load each browser merges its old `chlorum_135` choices into available slots. Existing server choices and explicit removals take precedence. Extra open tasks remain in the backlog. After acknowledgement the browser keeps the original data as `chlorum_135_backup`.

For deployment, apply `supabase/daily-plan.sql` after the existing schema and sync role, deploy the updated `equipe-portal` function with its existing personal-link authentication settings, then publish the frontend. The old frontend can continue using the updated API during rollout.
