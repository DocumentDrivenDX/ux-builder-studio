**On Batten: the App Expert**

Steps:

1. Studio UI → Batten host: attach a file (operation)
2. Batten host → Object storage: write it, scoped to the conversation
3. Studio UI → Batten host: send a message (operation)
4. Batten host → Conversation: the assistant takes the turn
5. Conversation → Model capability: stream, with the operations it may call as tools
6. Model capability → Conversation: tool call: a declared operation
7. Conversation → Batten host: run it as the person (writes need their confirmation)
8. Conversation → Realtime: stream the reply to the browser
9. Realtime → Studio UI: the reply

Not shown: Gaps: batten.model version 1 is text only (no streaming, no tools), and the declared conversation in Batten's SD-003 is not designed. OUI's agent worker and rooms have no Batten equivalent yet.
