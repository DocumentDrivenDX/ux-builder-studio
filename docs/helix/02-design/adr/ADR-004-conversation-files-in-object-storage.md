---
ddx:
  id: ADR-004
  authoring:
    home: repo
---

# ADR-004: Conversation files are kept in the host's object storage, in Batten's terms

**Status**: Accepted for the studio. The service-principal use is listed as M3
in [ADR-002](ADR-002-act-as-the-signed-in-user.md), pending the operator's
confirmation like M1 and M2.

## Problem

Files people give the App Expert must be kept between turns (the model looks
again later) and must survive restarts. A Databricks App's disk does not last.
The studio's records are in Lakebase, but files of up to 20 MB don't belong in
a database. Batten defines object storage (CONTRACT-006,
`batten.storage.objects/1`) with a local and a Unity Catalog volume provider.

## Decision

- The studio declares object storage as its own requirement in its
  `batten.application` document: requirement `storage`, resource
  `conversation-files`, operations read, stat, write, delete and list, feature
  `create_only`, settings validated by Batten's storage schema.
- Each host profile binds it: `uxbs.objects.local` (a folder in the data
  folder) and `uxbs.objects.volumes` (a Unity Catalog volume, the app's `files`
  resource, through the workspace Files API).
- The two adapters are the studio's, in TypeScript, keeping to CONTRACT-006's
  rules for the part the studio uses: key rules, create-only writes published
  whole, exact deletes, shallow or recursive bounded listing, errors with the
  contract's codes and no native paths. Batten's own providers are Python and
  in-process; the studio is a Node process.
- What a key holds (name, type, who attached it, removed or not) is the
  conversation's record, not the store's (CONTRACT-006: application metadata
  is the application's).
- On Databricks the volume is written and read as the app's service principal.
  The studio decides who reaches which file (a person, their own
  conversations' files only); Unity Catalog is not asked to enforce it per
  person, and the binding claims no per-person enforcement.

## Why We Chose This

- **Over Lakebase (the studio's file copy)**: large binary rows in the
  studio's state table, copied on every change.
- **Over the person's token for the volume**: every builder would need write
  access to the whole volume, so anyone could read others' files directly
  through the Files API. The studio's check is narrower.
- **Over a studio-only storage interface**: Batten already defines it; using
  its requirement and settings means a host change, not a studio change, when
  Batten's providers can serve a Node host.

## Consequences

**Good**: files are where the workspace keeps files, governed by Unity Catalog
grants on one volume; the local studio behaves the same.

**Trade-offs**: two adapters to keep in step with CONTRACT-006 until Batten's
providers can be used. No malware scan: files are only parsed and given to the
model, never served to another person.

**Drift signals**: a second storage interface; a file's bytes in an event, a
turn record or a stored message; a read of a file outside its conversation.
