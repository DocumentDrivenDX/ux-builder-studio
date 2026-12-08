**Today: the App Expert**

Steps:

1. Studio UI → Studio server: attach a file: store it
2. Studio server → Object storage: write the file and its text
3. Studio UI → Realtime server: send the message
4. Realtime server → Agent worker: a turn
5. Agent worker → Model: stream, with tools
6. Model → Agent worker: tool call: e.g. apply operations
7. Agent worker → Realtime server: run that tool in the person's UI room
8. Realtime server → Studio UI: the room runs it (through the studio server)
9. Agent worker → Studio server: keep the conversation
