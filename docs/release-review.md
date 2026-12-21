# Release review: privacy and lifecycle

This note describes Dash Suggestions v0.1.5 in the stock GNOME Shell 51 Dash. It is not an extensions.gnome.org (EGO) approval.

## Notification data and local storage

- Optional **notification context** uses the sender app, time, urgency and acknowledgement state of current notifications. It does not inspect notification titles or bodies.
- **Notification title affinity** is a separate opt-in, off by default. It also requires local learning and GNOME's app-usage privacy setting to be enabled. This mode reads exact titles from current Shell notifications in memory to associate them with a subsequently focused app. Neither mode reads notification bodies.
- Raw titles and notification bodies are not stored or sent over the network. The extension stores bounded app associations and HMAC-SHA256 title digests in the local aggregate `history.json` (capped at 512 KiB). The separate private `notification-title.key` contains the local secret. This is not anonymization.
- Entries older than 90 days do not contribute to ranking and are omitted from the next snapshot. A dormant file is not proactively rewritten. Turning off title affinity, turning off learning, an observed GNOME privacy opt-out, or resetting history are intended to remove saved title associations and delete the key. Normal extension disable does not erase saved history. Reset from preferences while disabled invalidates the saved generation; file deletion occurs on the next enable. GNOME privacy changes made and reverted entirely while disabled cannot be observed. See [persistence](persistence.md).
- v0.1.5 has a known failure path: a filesystem error deleting the title key can interrupt privacy reconciliation. See [the EGO review follow-up](https://github.com/Vyachean/gnome-extension-dash-suggestions/issues/106). Do not interpret the intended deletion behavior above as a guarantee when filesystem operations fail.

## Packaging and verification

The [EGO review guidelines](https://gjs.guide/extensions/review-guidelines/review-guidelines.html#metadata-json-must-be-well-formed) reserve the numeric `version` field for EGO, and the [metadata documentation](https://gjs.guide/extensions/overview/anatomy.html#version-name) distinguishes it from the human-visible `version-name`. Keep the existing numeric version and `version-name` in the GitHub/Extstream ZIP and leave the existing release workflow intact. For an EGO submission artifact, leave EGO's numeric field to the site; keep `version-name` and validate that separate artifact before upload. This note does not add a second packaging pipeline.

GNOME 51 integration CI covers representative lifecycle and preferences behavior. It does not substitute for a physical touchpad, an actual lock screen, alternate themes or fractional scaling. Native drag can defer visible redisplay until the drag finishes; no new recommendations should be computed from disabled data in the meantime. See [releasing](releasing.md) for package verification and the distinction from an Extstream installation test.
