# Spec delta — cs-h6-pwsh-history-flood

## MODIFIED requirements

### Terminal shell integration (CS-30, `k8x-term`)
- **R-H6-1** The PowerShell integration emits the preexec marks (`633;E`, `133;C`) once per command line the user
  submits in the session, and never for history entries loaded at shell start. It does not change PSReadLine
  options (no history handler). Without PSReadLine, prompt marks still flow and detection degrades silently.
