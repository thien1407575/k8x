# cs-h9-gear-sidebar-resize — Proposal

## Why
Maintainer request (2026-11-22): "làm thếm icon setting, thêm khả năng điều chỉnh kích thước sidebar".
Settings can only be opened with Ctrl+, or the command palette; there is no visible entry point. The resource
sidebar has a fixed 232 px width.

## What changes
- A gear button in the titlebar (next to the Terminal button) opens Settings by dispatching
  `workbench.openSettings` with source `menu`.
- A vertical separator on the right edge of the expanded sidebar resizes it by pointer drag or keyboard
  (180–480 px, default 232). The width is in-session only (like `navState.collapsed`); persisting it in the
  layout snapshot is a later follow-up.

## Impact
Zone C only (UI). No IPC, no settings schema change, no new dependency.
