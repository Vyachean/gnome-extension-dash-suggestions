# Architecture review before adaptive learning

Review of PR #11 and the existing ranker, projection, packaging, settings and integration harness. GNOME 51.1 baseline CI passed before the review.

- Separate composition root, native Dash integration and Shell context source. Pure ranking, projection and capacity stay independent of GJS. No custom dock abstractions.
- Geometry must not use animated preferred icon width. Use theme extents and native minimum icon size; check height as well as width. Exact narrow-screen fit, non-default themes/scales and separator measurement still require tests.
- Zero requested count and GNOME privacy opt-out must not query AppUsage. Test actual read counts.
- Roll back partially registered context signals on setup failure.
- Deferred stock redisplay can still race the projection. Hover/menu stability, drag/drop positions, launch, distinct presentation and unsupported/conflicting extensions require targeted native tests (#4). Do not claim production readiness.
- Ranking is deterministic but weights are provisional; prior and frequency normalization need evaluation on sparse histories. No learning data collected yet (#5). Do not add persistence until bounded aggregates and reset/opt-out are specified.
- Preferences rendering/binding, localization, license and performance remain open (#7, #8). CI cache effectiveness requires actual warm-cache measurement.

Each change must pass strict type checks, lint, unit/package tests and real Shell integration before squash merge. Keep manual visual review optional for development; do not equate passing smoke tests with full UI coverage.
