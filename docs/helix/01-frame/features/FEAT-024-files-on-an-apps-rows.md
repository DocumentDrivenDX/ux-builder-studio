---
ddx:
  id: FEAT-024
  authoring:
    home: repo
  links:
    - prd
    - feature-registry
---

# Feature Specification: FEAT-024 — Files on an app's rows

**Feature ID**: FEAT-024
**Priority**: unprioritised (no PRD item; roadmap theme 4, "an app's own files in object storage")
**Owner**: operator to assign
**Covered PRD Subsystem(s)**: Apps and releases
**Covered PRD Requirements**: none (from the roadmap and the design system's Attachments pattern)
**Cross-Subsystem Rationale**: None — single subsystem.

## Overview

People attach files to a row of an app: a contract on a deal, a receipt on an
expense, a signed form on a request. The row's screen lists its files, with who
added each and when; people who may change the row add and remove them, and
people who may see the row open them.

## Problem Statement

- **Current situation**: not built. An app can take a file in only as an
  import, whose text its action reads (at most 10 MB); a field can hold a link
  to a file kept somewhere else. The studio keeps the App Expert's conversation
  files in the host's object storage ([ADR-004](../../02-design/adr/ADR-004-conversation-files-in-object-storage.md)).
- **Desired outcome**: a record declares that its rows have files, and a
  screen shows them with the design system's Attachments pattern, with no code
  of the app's own.

## Requirements

FILE-01. A record declares files in `umf.app`: which roles may add and remove them (default: whoever may change the row), the largest file (default 20 MB, at most 50 MB) and the kinds allowed (default: documents, spreadsheets, pictures, PDFs and text).
FILE-02. A screen of one row shows its files with a `files` region in `umf.ux`: each file's name, kind, size, who added it and when, with Add, Open and Remove as the person may.
FILE-03. A file is checked before it is kept: its kind from its bytes, not its name, against the kinds allowed, and its size. A file that fails is refused with the reason; nothing is kept.
FILE-04. Who may open a file is who may see its row, as the app's access rules say, checked on every open. Removing a row's access removes access to its files.
FILE-05. A file is never changed in place. Adding a file with a name already on the row keeps both, the newer first; removing a file hides it at once and its bytes are deleted after the app's undo window.
FILE-06. Draft and live data keep their files apart. A draft on sample data has files of its own, and publishing a release never copies them into live data.
FILE-07. The row's history says who added or removed which file, and when.
FILE-08. The App Expert can declare files and the region, and sees a row's files (names, kinds, sizes) when it reads a screen; it never reads a file's contents through the app.

## Design notes

- **Bytes**: the host's object storage, the same requirement the studio
  already binds (`batten.storage.objects/1`, CONTRACT-006): a folder locally, a
  Unity Catalog volume on Databricks. Keys:
  `apps/<app>/<draft|live>/<record>/<row>/<file>/original`. Writes are
  create-only, so a key is never overwritten.
- **What a file is** (name, kind, size, its row, who added it, when, removed
  or not) is a row of the app's own data, in a record the studio keeps for each
  record with files. That makes files follow the app's access rules, history
  and undo, as any other row does (CONTRACT-006: application metadata is the
  application's).
- **Access**: on Databricks the volume is read and written as the app's
  service principal, like conversation files (maintenance exception M3 in
  ADR-002). The studio decides who reaches a file from the row's access, so
  Unity Catalog doesn't enforce it per file. This needs the operator's
  confirmation, as M3 did.
- **Upload**: the page sends the bytes to the studio's server, which checks
  them, writes the object, then runs the app's own add of the file row as the
  person. If the row's add is refused, the object is deleted.
- **Not scanned for malware.** The studio doesn't open a file's contents; it
  serves each one as a download, with its checked type and
  `Content-Disposition: attachment`, never shown inline in the app's page.
- **Batten**: object storage from a Node host is
  [upstream proposal 5](../../upstream-proposals.md). An application's files
  attached to its rows is a second need for it, and gets a draft design PR to
  Batten, as each gap does.

## Decisions for the operator

- Whether a volume written as the app's service principal, with the studio
  deciding who opens each file, is acceptable for apps' files (as M3 is for
  conversation files), or whether files must be readable through Unity Catalog
  grants per person.
- Whether files need a malware scan before anyone else may open them.

## Dependencies

- **Other features**: FEAT-006 (draft and live data), FEAT-014 (the object
  storage it shares).
- **External services**: object storage (a Unity Catalog volume on
  Databricks).
