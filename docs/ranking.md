# Ranking baseline

The pure ranker is independent of Shell, settings and persistence. It takes eligible app IDs, displayed and excluded IDs, an ordered GNOME AppUsage prior, optional aggregate history, a count, and an explicit time. With no history, preserve the GNOME ranking. With no evidence, return no recommendations rather than arbitrary installed apps. When disabled, return no recommendations and the caller must not read usage.

When history exists, the initial score is 25% reciprocal prior rank, 45% frequency normalized by the maximum eligible observed frequency, 30% recency with a 14-day half-life. These are provisional engineering defaults, not empirically optimized weights. Ties use ID order; invalid samples are ignored. History is not collected yet. Time/day, transitions, running affinity and notifications will be added only with their concrete input requirements, not as placeholder interfaces.

Native Dash currently supplies GNOME AppUsage only; the visible count remains three until preferences and capacity are implemented. Actual eligibility is checked by GNOME parental controls; current favorites and running apps are excluded. The ranker supports arbitrary finite nonnegative counts independent of presentation.
