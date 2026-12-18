# History invalidation alternatives

Research note for issue #56 (subtask of #39). This describes the current design and evaluates alternatives; it does not change runtime behavior or add coordination state.

## Current state and operations

There are three relevant state holders:

| Holder | State | Scope |
| --- | --- | --- |
| GSettings | `learn-usage` and unsigned `history-reset-generation` | Shared across preferences and Shell processes; each key is independently stored |
| `HistorySession` | model, dirty bit, epoch, restore readiness | One Shell process/session |
| `HistoryStorage` | revision and promise tail | One Shell process, shared across enable/disable |

The preferences UI advances generation when its learn switch is turned off and when Clear is pressed. The Shell also advances generation for an observed policy opt-out and parental-filter change. Every observed generation change clears the session and queues a file deletion. `HistoryStorage.reset()` immediately invalidates queued restores and saves by its in-memory revision, then serializes deletion after an already-running file operation. Saves use GIO replacement with `REPLACE_DESTINATION`; this provides file replacement semantics, not a transaction spanning the file and GSettings.

GSettings writes normally propagate individually. GIO does provide a delay/apply mode for an atomic group of settings changed through the *same* delayed `Gio.Settings` object, but this UI uses ordinary immediate bindings and ordinary `set_uint()` calls. It does not group `learn-usage` with generation, and another process cannot join an un-applied local change set. Even a grouped settings apply would not transact with history.json. See [Gio.Settings](https://docs.gtk.org/gio/class.Settings.html) and [GSettings delay](https://gnome.pages.gitlab.gnome.org/gtk/gio/method.Settings.delay.html).

The generation is a crash-surviving invalidation marker, not a lock or cross-process queue. The file header records a generation and restore rejects a mismatch. A running Shell responds to notifications; an off/on cycle entirely while Shell is stopped is invisible unless the preferences process has advanced the marker. File serialization and stale-operation rejection apply only to users of the same `HistoryStorage` instance. Two Shell processes would each have a distinct queue and revision and could race their atomic replacements/deletions.

## State transitions

`G` is the shared generation; `F(g)` is a history file encoded with generation `g`; `—` means absent. Counts below are logical calls, not claims about physical disk writes (GSettings backends and GIO may coalesce or defer backend I/O).

| Event | Current transitions | Relevant failure/counterexample |
| --- | --- | --- |
| Preferences opt-out, Shell running | UI writes `learn=false` and advances `G`; Shell observes policy and advances `G` again; each observed generation update clears memory and schedules reset. Usually two generation increments and multiple reset requests for one user action. | Signal delivery/order can vary. A crash after the `learn=false` key is durable but before the UI callback writes generation leaves `F(G)` looking current. Re-enable before Shell observes the off state can retain history. |
| Preferences opt-out, Shell disabled | UI writes `learn=false`, advances `G`; no file deletion until next enable. | If process dies between the two independent setting updates, the old generation remains. If later re-enabled, old file can match. |
| External `gsettings` opt-out, Shell running | External writer changes `learn=false`; Shell observes it, advances `G`, clears and deletes. Normally one generation increment and at least one reset request. | Crash before Shell handles the notification, followed by external re-enable, leaves no durable off marker. |
| External opt-out and re-enable while Shell disabled | Both policy values change; no extension process observes the interval and no generation changes. | Cannot infer the missed interval from the final `learn=true`. A generation written only by the UI does not cover arbitrary external writers. |
| Explicit Clear, Shell running | UI advances `G`; Shell generation handler clears and resets. One generation increment, one intended deletion (plus any concurrent lifecycle reset). | If the generation set fails, there is no cross-process marker; current UI ignores the return value. If Shell is absent, deletion waits for next enable. |
| Clear concurrent with a save in same Shell | Storage revision changes immediately; queued old saves are skipped, active replacement may finish, then deletion runs. | Crash after replacement completes but before queued delete: stale file remains. Generation mismatch prevents its restore when generation update was durable. |
| Failed replace/delete | Queue tail recovers after a rejection, allowing later operations; failed save leaves session dirty for a later flush. | Failed deletion can leave bytes on disk. If generation persisted, those bytes are rejected on restore; if marker did not persist or wrapped back, they may be accepted. |
| Rapid off/on | If both values are observed by Shell, off invalidates/deletes and on starts a restore ordered behind same-instance operations. | Off/on while Shell disabled, or before callbacks run, can collapse to final `true`. Separate settings writes do not preserve evidence of the transient off state. |
| Generation wrap | Increment is modulo 2^32. | After 2^32 increments, an ancient file with the same generation can match again. This is practically remote, but the counter is not mathematically unique. |
| Multiple preferences processes | Each reads current `G`, computes `G+1`, then writes. | Simultaneous Clear actions can both read `n` and write `n+1`: one logical reset is lost. GSettings key updates do not provide compare-and-swap or serialize the read-modify-write at the application level. |
| Two Shell processes | Each has independent storage queue/revision and may restore/save/delete. | A process can atomically replace history after another process deleted it. Atomic replacement prevents torn file contents, not stale-writer resurrection or cross-process ordering. |

## Alternatives considered

| Alternative | Benefit | Counterexample / cost |
| --- | --- | --- |
| Remove the UI generation increment and rely on Shell | Avoid duplicate increments when Shell is running. | Loses durable invalidation when Shell is disabled, exactly when preferences must preserve opt-out. Does not cover Clear while disabled. |
| Keep only the UI increment | Removes one normal duplicate generation increment. | External `learn-usage` writes and GNOME privacy changes are not guaranteed to pass through this preferences UI. Shell still needs to invalidate observed policy changes. It also cannot fix crash between the UI's independent setting writes. |
| Store an explicit pending-reset boolean | Makes invalidation intent explicit. | Boolean set/clear races between multiple writers and crashes; recovery needs a protocol and more settings transactions. It cannot atomically coordinate with file deletion. |
| Use a timestamp/random token instead of a wrapping uint | Makes accidental generation reuse negligible. | Still a non-atomic cross-process read-modify-write unless writers generate independent tokens; concurrent reset ordering and file coordination remain. Requires schema/format migration. |
| Put opt-in state and generation in one atomic GSettings apply | Can close the settings-only crash gap for the controlled UI path. | External writers still bypass it; Shell policy includes GNOME privacy and parental restrictions; no atomic transaction with history replacement/deletion; bindings and settings-object lifecycle need redesign. |
| Add an interprocess lock or shared storage queue | Could serialize multiple Shell writers. | Requires lock ownership, stale lock/crash recovery, and platform-specific coordination; does not make settings and file operations one transaction. New coordination implementation is explicitly outside this research task. |

## Redundant work estimate

For one ordinary preferences opt-out observed by a running Shell, the present paths can produce **two generation writes** (one in prefs, one in Shell), and the Shell may receive two generation notifications and enqueue **two deletes**. The queue makes the deletes harmless and sequential; deleting a missing file succeeds. The preferences-side write is still necessary for disabled-Shell invalidation, while the Shell-side path is needed for non-UI policy changes. Explicit Clear normally causes **one generation write and one delete**. A Shell-observed external opt-out normally causes **one generation write and one delete**. These are upper-level operation counts: settings may report a no-op if the second writer sees updated state, and the exact duplicate count depends on notification timing. The current UI computes from its current `get_uint()` value at callback time, which often means the Shell's increment follows the UI's already-visible value, yielding an actual second increment.

The duplicate normal-path work is small: a couple of integer setting updates, in-process resets, and idempotent async delete attempts; it does not rewrite history. Removing one increment safely would require a reliable distinction between UI-originated and external policy transitions or a shared invalidation protocol. The alternatives that preserve disabled-Shell opt-out do not provide a safe, meaningful simplification without additional coordination.

## Recommendation

**No change recommended.** Keep the current generation mechanism. Its redundancy is bounded and its two writers cover distinct lifecycle cases: preferences can persist intent while Shell is absent, and Shell can detect policy changes from other sources. Document the residual crash windows, external rapid-toggle limitation, per-process queue scope, and practical generation-wrap assumption. A stronger guarantee needs an approved cross-process protocol and focused integration coverage; a schema or coordination change is not justified by the small redundant-operation saving alone.
