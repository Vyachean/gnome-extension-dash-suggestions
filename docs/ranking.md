# Ranking baseline

The pure ranker is independent of Shell, settings and persistence. It takes eligible app IDs, displayed and excluded IDs, an ordered GNOME AppUsage prior, optional aggregate history, a count, and an explicit time. With no history, preserve the GNOME ranking. With no evidence, return no recommendations rather than arbitrary installed apps. When disabled, return no recommendations and the caller must not read usage.

When history exists, the initial score is 25% reciprocal prior rank, 45% frequency normalized by the maximum eligible observed frequency, and 30% recency with a 14-day half-life. All weights remain provisional engineering defaults, not empirically optimized values. Frequency is a decayed aggregate, not a recent activation rate; with the available aggregate and last-use timestamp, the ranker cannot reconstruct recent activation frequency exactly. In particular, sparse frequency must not be interpreted as weak evidence that a newly emerging habit should be penalized. Ties use ID order; invalid samples are ignored.

Deterministic ranker scenarios cover temporary intensive work, accumulating changed habits, one-off activation, stable routines and a return to an old routine. They exercise existing aggregates and do not add history fields or claim representative real-world recommendation quality.

Native Dash currently supplies GNOME AppUsage only; the visible count remains three until preferences and capacity are implemented. Actual eligibility is checked by GNOME parental controls; current favorites and running apps are excluded. The ranker accepts finite counts of at least one, floors fractional counts, and has no policy cap; zero or invalid counts produce no recommendations.
