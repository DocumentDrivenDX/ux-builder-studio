**Today: a schedule and its messages**

Steps:

1. Studio server tick → PostgreSQL: claim the firing once (app, schedule, instant)
2. Studio server tick → App engine: run the action as the app, with the schedule's role
3. App engine → PostgreSQL: change the live rows
4. App engine → Studio server tick: messages to send
5. Studio server tick → Inbox: deliver: idempotent, rate-limited
6. Person → Inbox: read it above the app
