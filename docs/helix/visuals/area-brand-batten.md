**On Batten: capturing a brand from a website**

Steps:

1. Studio UI → Batten host: POST /api/operations/capture-brand
2. Batten host → capture hook: hook(call, context, proceed)
3. capture hook → Headless browser: render the address the person typed (PNG)
4. Headless browser → The website: approved hosts only, in a sandbox
5. Headless browser → capture hook: the screenshot
6. capture hook → capture hook: measure colours, propose options
7. capture hook → Object storage: keep the screenshot
8. capture hook → Batten host: proceed(): keep the capture as a record
9. Batten host → Studio UI: options

Not shown: Gaps: batten.browser version 1 renders only hosts the operator approved, not one a person types, and can't render a document the app supplies (the PRD's PDF). The colour analysis is JavaScript today, and hooks are Python.
