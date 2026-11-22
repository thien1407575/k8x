# Spec delta — cs-h7-chip-proposed-api

## MODIFIED requirements

### Terminal chips (CS-30, `ui`)
- **R-H7-1** The terminal is created with the xterm options the chip layer needs (`allowProposedApi`), so a
  detected command gets its chip on real xterm.
- **R-H7-2** Chip/link hooks are best-effort: an error while registering a chip never stops later output from
  being written, never drops a credit ack, and never escapes the session event handler.
