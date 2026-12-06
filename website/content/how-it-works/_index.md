---
title: How it works
cascade:
  type: docs
---

The studio is a web app with a server, an AI worker and a database. It runs on your machine or as a Databricks App.

{{< diagram name="studio-context" alt="The studio between people, the Databricks workspace and the AI model" caption="Who and what the studio talks to." >}}

## Built on four open-source projects

- [UMF](https://github.com/DocumentDrivenDX/umf) is the schema fabric. The studio registers its vocabularies through UMF's extension API and uses UMF to validate every change and deploy the tables.
- [Batten](https://github.com/DocumentDrivenDX/batten) vocabularies and service inventory: the studio's hosts are `batten.host` documents, and each app's needs are a `batten.application` document whose requirements name capabilities in Batten's inventory.
- [ux-builder](https://github.com/DocumentDrivenDX/ux-builder) supplies tokens, themes, widgets, patterns, diagrams and the palette engine.
- OUI (`@ouispec/*`) lets the App Expert operate the studio's controls the way a person does.

## Whose identity each call uses

The studio makes every call for a person with that person's token. {{< diagram name="identity-per-call" alt="Which identity each call to the workspace uses today and which the decision requires" caption="For each call to the workspace, whose identity it uses today and whose the decision requires." >}}

## From a change to a deploy

{{< diagram name="deploy-pipeline" alt="Steps of the Databricks deploy command in order" caption="What a deploy does, in order." >}}
