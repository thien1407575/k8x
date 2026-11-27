# CS-34 — Feature: Inspector UX redesign (Pod, Service, ConfigMap, Secret)

Status: DESIGN. Companion files: `ui-ux.md` (design, wireframes, open questions), `mockup.html` (clickable), `current-state.md` (audit; P1..P11 are its problem numbers), `proposal.md`. Design only: no code. All open questions were answered on 2026-11-23 (maintainer): user preferences became Settings › Inspector options with the recommended defaults (`ui-ux.md` §8); the rest were decided per recommendation. The maintainer approves the mockup personally.

## 1. Goal

One inspector frame for all kinds, with a clear information hierarchy and the same interactions everywhere. Today each section was approved alone (CS-08/17/21/24/25), so the Pod panel and the generic panel differ in header, headings, actions and states (P1, P2, P6). The redesign fixes that without changing any approved behaviour of Secret reveal, clipboard, port-forward, Events or panel docking.

## 2. User goals per kind

| Kind | The user opens the inspector to... | Needs within 2 seconds |
|---|---|---|
| Pod | find out why it is unhealthy, then go to logs or a shell | state + restarts + last termination reason per container, Warning events, one-click Logs/Shell per container |
| Service | check how it is exposed and reach it | type, cluster IP, ports with target, whether endpoints are ready, a port-forward button per port |
| ConfigMap | read a value or find a key | key list with sizes, readable values, per-value Copy, binary keys named |
| Secret | confirm a key exists and, rarely, read one value | type, keys with byte sizes, masked values, audited per-key Reveal |

Shared: copy the name, refresh, open YAML, follow a link (owner, node, referenced ConfigMap/Secret, endpoint pod), close with Esc.

## 3. Today -> proposed, per kind

### 3.1 All kinds (frame)
| Today | Proposed | Fixes |
|---|---|---|
| Two header patterns; Pod has no Close or Open YAML; generic has kind label above name | One header: kind icon + name + copy, namespace + kind-specific chip, primary actions, one Refresh, overflow menu, Close; Esc works everywhere | P2, P3, P5, P10 |
| Two section-heading styles (muted `h3` vs uppercase faint) | One heading: collapsible button, sentence case, `muted`, 600 weight, count chip | P1, P9 |
| No summary; facts scattered across Metadata, Overview, Pod grid | Summary strip under the header: 3-5 facts, no caption repeating a chip | P4, P5 |
| No sticky navigation; 13 sections at about 380 px | Sticky section jump bar (Pod Layout A, default) or tabs (Layout B); user setting `inspector.podLayout` | P4 |
| Three error frames; no deleted state; forbidden is generic | One state set: loading skeleton, error, forbidden, deleted while watching, empty | P6 |
| About 380 px, no resize | 400 px default, min 320, resize handle; width is the `inspector.width` setting; layout holds 320-640 | P7 |
| Prose without `ch` cap | Prose capped at 80ch | P11 |

### 3.2 Pod
Summary strip (Ready, Restarts, Node, Pod IP, QoS, Age) replaces the Status/Phase grid (P5). Container cards show state chip (icon + text), restart count, last termination (reason, exit code), image with copy, ports, resources, probes, and per-container Logs and Shell buttons; init containers hidden when none (P4). Events moves up, directly after Containers, because it is the most actionable block on a failing Pod (P4). Usage/History merge into one "Usage" section; New open-by-default Environment section shows every variable per container with its resolved value and source (literal, ConfigMap key, downward API, envFrom expanded); Secret-sourced values masked with CS-24 Reveal rules; ConfigMap/Secret mounts listed (maintainer request 2026-11-23). Pod spec and Conditions collapse by default; Labels, Annotations and Owner merge into Metadata. Environment sources link to the ConfigMap/Secret inspector.

### 3.3 Service
Port rows become a column-aligned list: name, port/protocol, target, one explicit Port-forward button per row (P8), active state "Forwarding -> localhost:N" with Copy and Stop. Header keeps the CS-25 Port-forward entry. Selector shown as chips next to Endpoints. New Endpoints section (ready/not-ready, node, pod link), on by default, setting `inspector.serviceEndpoints`; needs a read-only EndpointSlice list. Rare fields (IP families, external IPs, affinity) move to Connection, below the fold.

### 3.4 ConfigMap
Data section keeps CS-24 behaviour (2 KiB expand, per-value Copy, binary keys by name and size). One Refresh in the header instead of a section Refresh (P3); the redundant "Data" label inside a region of the same name goes (P5). Summary strip: key count, total size, age.

### 3.5 Secret
Same Data section as CS-24 (masked, per-key Reveal, 30 s auto-hide, Copy disabled until reveal, no Reveal all). Type chip in the header. Redundant per-section Refresh removed; the header Refresh re-masks every key (CS-24 rule). The `kubernetes.io/tls` variant shows `tls.crt` / `tls.key` as normal masked keys. A certificate summary (subject, validity, SANs) is NOT derivable from metadata today; it appears only as a clearly marked proposal; decided 2026-11-23: a separate Zone A change, not this one (OQ-34-4).

## 4. Unchanged (binding decisions, see `current-state.md` section 3)

1. Secret masking and reveal: fixed-width mask, size from `byteLen`, one key at a time, audited `secret.reveal` (`agentAllowed:false`), no global mask-off, value never in tooltip/title/aria/data-*, re-mask on Hide, 30 s, unmount, target switch, Refresh, stale, collapse.
2. Clipboard: Secret Copy `aria-disabled` until reveal with `aria-describedby` hint; ConfigMap per-value Copy; Copy name uses the activity target name, not cluster text.
3. ConfigMap and Secret are read-only; YAML is the edit path.
4. Events: wire order, newest first, heading `Events (N . W warnings)`, Warning = icon + word + tone, neutral truncation and empty copy.
5. Panel: docked in the right zone, closes only by Esc or X (never outside click or second row click), arrow-key retarget after 150 ms, one preview tab, Esc refocuses the row.
6. Port-forward (CS-25): Service only, TCP only, popover with Local port, Enter = Start, Esc = Cancel, cap 8 per window, disabled rows show a visible reason, no "Open" in v1.
7. Untrusted content: cluster text as React text only, truncation with full value reachable and copyable (not for masked values), inline SVG icons (DECISIONS #36), compact density (#9).

## 5. Non-goals

- Editing ConfigMap/Secret values in place; changing reveal/audit/clipboard rules.
- Other kinds (Deployment, Node, CR): they inherit the frame later (separate slice).
- Back/forward navigation between linked objects (OQ-34-8).
- Pod container-port forwarding in the inspector (existing CS-11 dialog stays; OQ-34-7).
- Metrics, topology, log or shell viewer redesign; sidebar or list changes.
- Certificate parse for TLS Secrets (OQ-34-4): separate Zone A change.
- Global unmasking of Secret values (OQ-34-11): never a setting; CS-24 rule.
- Copying Freelens branding or code; only patterns from research section 8.

## 6. Acceptance for the design phase

- `ui-ux.md` follows ui-quality section 2.9 order; checklist items 1-21 each have a verdict.
- `mockup.html` runs offline, shows the 5 kind variants, both themes, 6 states, and a Settings › Inspector preview that switches Pod layout A/B, width 320-640 px and every option.
- Open questions answered 2026-11-23 (settings + decisions, `ui-ux.md` §8/§9).
- Maintainer approves the mockup personally; then `design-review.md` and implementation slices are planned: frame + kinds (Zone C), Pod Environment data (Zone B; Secret values only through the Zone A per-key reveal path), Inspector settings keys in `k8x-config` (Zone A, Fable review) + SettingsPanel group (Zone C), Service EndpointSlice read (Zone B).
