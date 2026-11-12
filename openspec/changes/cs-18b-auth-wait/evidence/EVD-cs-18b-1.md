# EVD-cs-18b-1 — auth-wait banner + countdown + Cancel (screenshot)

MANUAL CHECK NEEDED (requires a display + kind; not producible by the automated run).

Automated coverage (green): `ui/src/App.authwait.test.tsx` (9/9) drives the banner, countdown, Cancel -> `No cluster`.

Capture steps (no binaries committed; attach the screenshot to the PR):
1. `just kind-up` -> `./.tmp/kubeconfig`.
2. Copy it (do NOT touch `~/.kube`): `cp .tmp/kubeconfig .tmp/kubeconfig-exec` and change the kind user to an `exec` entry whose `command` is a script that sleeps 30 s
   (Windows: `.cmd` with `ping -n 31 127.0.0.1 >nul`; Unix: `#!/bin/sh` + `sleep 30`), `interactiveMode: Never`.
3. `pnpm -C ui build && KUBECONFIG=<abs path of .tmp/kubeconfig-exec> cargo run -p k8x-app`.
4. Pick the context: after ~0.8 s the banner shows "Waiting for browser login… (exec plugin/MFA)", the context name, a `m:ss` countdown from 2:00 and a Cancel button. Screenshot.
5. Click Cancel: banner returns to `No cluster`, picker back on the placeholder, no error frame. Screenshot.
