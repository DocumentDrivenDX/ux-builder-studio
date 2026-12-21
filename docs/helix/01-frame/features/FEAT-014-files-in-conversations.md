---
ddx:
  id: FEAT-014
  authoring:
    home: repo
  links:
    - prd
    - feature-registry
---

# Feature Specification: FEAT-014 — Files in conversations

**Feature ID**: FEAT-014
**Priority**: unprioritised (no PRD item)
**Owner**: operator to assign
**Covered PRD Subsystem(s)**: App Expert; platform
**Covered PRD Requirements**: none (not in the PRD; from the operator's direction)
**Cross-Subsystem Rationale**: Storage is a host capability (Batten `batten.storage.objects/1`); the App Expert uses it.

## Overview

A person gives the App Expert files with a message: a screenshot of a screen
they like, a photo of a whiteboard, a spreadsheet of what they track today, a
policy as a PDF or Word file. The App Expert reads them before it builds.

## Problem Statement

- **Current situation**: implemented. OUI carries files by reference and gives
  the model what it can read (its attachment seams and tools). The studio
  stores, checks and converts them (`server/attachments.ts`) in its object
  storage (`server/objects.ts`): a folder on this machine, a Unity Catalog
  volume on Databricks. ux-builder's Conversation shows the chips (patch 05).
- **Desired outcome**: the same on every host, through Batten's object storage
  providers once a Node host can use them.

## Requirements

FIL-01. A person must be able to attach up to 5 files to a message, by a button, a paste or a drop, and send a message that is files alone.
FIL-02. The studio takes pictures (PNG, JPEG, WebP, GIF), PDFs, Word (.docx) and Excel (.xlsx) files, and UTF-8 text; it refuses anything else before uploading, saying what it reads.
FIL-03. Each file is checked against what it claims to be; a picture is re-encoded for the model (at most 1,568 px on its longest edge and 1 MB); a PDF, Word file or workbook is given as its text (each sheet as CSV under its name).
FIL-04. Limits: 20 MB a picture or PDF, 10 MB a text, Word or Excel file, 50 files and 200 MB a conversation.
FIL-05. A turn reads only its own conversation's files, and only when the conversation is the person's.
FIL-06. Removing a file removes its bytes; the messages it was on still name it, marked removed. Deleting a conversation removes its files.
FIL-07. Files are kept in the host's object storage, declared as the studio's own requirement (`storage`, resource `conversation-files`), never in the app definitions or the studio database.
FIL-08. One reply can read up to 800,000 characters of the conversation's files (about 200,000 tokens as the studio estimates them), more than the largest document set (600,000), and keeps what it read through a build of about 80 steps. A model with a small context, or one the studio doesn't know, reads up to 120,000. Past the limit the App Expert is told what is left, and says which documents it did not read.
FIL-09. Given a document set, the App Expert reads all of it before it plans. What a reply reads is not kept for the next one, so it reads again the documents for what it builds.

## Non-Functional Requirements

- **Privacy**: a file's bytes and text reach only the model call of a turn in its conversation; they are not in events, turn records or stored messages.
- **Data handling**: the App Expert never copies a person's real rows from a file into sample data unless asked.
- **Cost**: a file read once is sent again with each later step of the reply, so the model's prompt cache must be marked wherever the model has one. On a Databricks endpoint serving Claude the mark is sent as `cache_control` (`agent/model.ts`).

## Edge Cases and Error Handling

- A password-protected PDF is refused with how to fix it.
- A picture that can't be made under 1 MB is refused.
- Files are not scanned for malware: they are only parsed by the studio and given to the model as text or a re-encoded picture, never served to another person.

## Dependencies

- **Other features**: FEAT-002, FEAT-008.
- **Decision**: [ADR-004](../../02-design/adr/ADR-004-conversation-files-in-object-storage.md).

## Out of Scope

- Files as an app's own data (an app record with attachments): a Batten object-storage requirement of the app, not yet built.
