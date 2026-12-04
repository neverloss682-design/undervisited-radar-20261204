# Undervisited Radar

Ranks the eligible Roblox games (< 25,000 visits) most likely to pass 100,000 visits within 30 days. Reads one snapshot from `/input/<id>.in` (or `$MAKEFUN_INPUT_DIR`) and writes `{"ranked": [...]}` to `/output/<id>.out`.

Approach: project each older game's 30-day visits from its recent daily level, damped log-growth trend, and staying power (favorites share, session length), penalising one-day spikes that fade; score brand-new launches separately on launch level; estimate the week kind (viral / normal / quiet / no-breakout) from the platform drift to set list length and strictness. Single-file TypeScript, no dependencies, deterministic.
