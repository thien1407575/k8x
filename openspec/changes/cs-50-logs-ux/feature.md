# CS-50 — Feature: Logs UX

## User story
As a k8x user reading a pod's logs I can spot errors and warnings at a glance, read timestamps without counting digits, see which pod I am reading, load older lines and toggle Follow from clearly recognisable icons, and see when I am looking at a previous (crashed) container.

## Behaviour
- **Level**: each line that declares a level (`level=…`, JSON `"level"`, `[ERROR]`, `ERROR …`, klog `E1112 …`) shows a 4-letter tag (`ERR`/`WARN`/`INFO`/`DBG`) coloured with the status tokens. Error lines also colour their message. Lines without a level look as before. The tag is text, so colour is never the only signal.
- **Timestamps** (toggle unchanged): `HH:MM:SS.mmm` UTC; hover shows the full original value.
- **Target**: a header names the pod and namespace at normal text size.
- **Load older**: an icon button (tooltip "Load older lines"), same behaviour: asks for 4× the tail, up to 50 000.
- **Follow**: an icon toggle (tooltip "Follow"); looks like "play to the live end", not Download. Pressed = following.
- **Previous container**: the existing toggle; while on, a strip says "Previous instance of `api` · restarted 7×".

## Out of scope
Level filter chips (Q1), exit code / terminated-at (Q2), tab-strip label size (Q3), local-time option (Q4).

## Evidence
No manual GUI evidence needed to merge until the first demo (#32). Unit tests listed in `tasks.md` are the acceptance.
