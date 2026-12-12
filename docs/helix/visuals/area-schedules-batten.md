**On Batten: a schedule and its messages**

Steps:

1. Scheduled jobs → Batten host: fire: run the declared operation, as the application
2. Batten host → Table provider: the action's row changes (several: Batten #35, #36)
3. Batten host → Declared effect: the action's notify step
4. Declared effect → Notifications: send, idempotent by the run
5. Notifications → Person: mail or chat
6. Person → Batten host: in-app inbox

Not shown: Gaps: sending from a declared action needs effects (CONTRACT-030); several row changes in one action is in Batten (#35, #36), not used by the studio yet; an in-app inbox is not a Batten construct (it could be records plus realtime).
