**A turn calls the model as the person**

Steps:

1. Builder → Studio API: sends a message
2. Studio API → Agent worker: starts the turn, with the person's token
3. Agent worker → Agent worker: asks for the model for this turn
4. Agent worker → Serving endpoint: chat request, bearer: the person's token
5. Serving endpoint → Agent worker: reply; usage recorded against the person
6. Agent worker → Studio API: typed operations that change the app

Not shown: Shows the behaviour ADR-002 requires. It needs @ouispec/agent-worker 0.56.0 (a per-turn model); until then the Databricks model is refused, not called as the app.
