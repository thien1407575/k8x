# CS-46 — Feature: one consistent Inspector

**Who:** anyone who opens an object in the right-hand Inspector.

**Today:** the Inspector looks different per kind. The name appears two or three times, there are several close buttons, two rows of navigation, text buttons that duplicate the list toolbar, and long words are cut mid-letter. After switching objects, parts of the previous one can stay on screen.

**After:**
- A small header: `Kind · namespace`, the name once, a status badge, one close button.
- A row of icon actions with a ⋯ menu. Delete lives only in ⋯ and still asks you to type `delete`.
- One row of tabs. Which tabs you see depends on the object (an Event shows Overview and YAML).
- Switching to another object always starts clean on Overview.
- Words wrap at word boundaries.
- A Pod's "Controlled by" is a link to its owner; a Related tab lists owners for other kinds.

**Not in this change:** the content of each kind's Overview (health, rules, subjects, expiry, Cordon/Drain, namespace switch). Those come in CS-47 and CS-48 on top of this frame.

**Safety unchanged:** read-only clusters still disable every write with a reason; protected namespaces and cluster objects still disable Delete with a reason; shell stays blocked on a safe cluster.
