**What a deploy does**

Parts:

- Check the app (resources and user scopes; fails naming the gap)
- Secret scope (create it and grant WRITE, or leave it as it is)
- Build the bundle (every file under 10 MB)
- Upload the source (workspace import-dir)
- Deploy (start compute if stopped; apps deploy)

Connections:

- Check the app → Secret scope
- Secret scope → Build the bundle
- Build the bundle → Upload the source
- Upload the source → Deploy

Not shown: Production deploys run this from CI. The platform side (the app, its resources and scopes) is created outside this repository.
