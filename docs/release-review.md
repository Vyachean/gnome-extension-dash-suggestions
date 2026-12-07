# Release review: privacy and lifecycle

Review of GNOME 51 runtime as of 2026-12-07. No network or raw activity log found in the shipped source. Learning and notification context are opt-in; local aggregate file is capped at 512 KiB. Notification content is not read. Pure ranker and persistence are separate from native integration.

Changes in this PR: reset focus dwell and previous-app association on restrictive session modes, handle externally added missing application exclusions without reopening preferences, honor exclusion key writability, make preferences signal teardown idempotent. Unit regression and real GTK tests added. No new daemon, timer, or dependency.

Known limitations: GNOME privacy toggles entirely while disabled cannot be observed. Reset from preferences while disabled invalidates saved data; file deletion occurs next enable. Expired entries do not contribute to recommendations, but a dormant file is not rewritten solely for expiry. Native drag temporarily defers redisplay even if privacy settings change, until the drag finishes; no further ranking reads when privacy is off. Exact lock-screen integration, alternate themes and fractional scaling not tested. Native Shell private API dependency is limited to GNOME 51. Release reproducibility and updater still require separate work.
