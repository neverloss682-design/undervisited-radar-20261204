# Undervisited Radar

Ranks the eligible Roblox games (< 25,000 visits) most likely to pass 100,000 visits within 30 days. Reads one snapshot from `/input/<id>.in` (or `$MAKEFUN_INPUT_DIR`) and writes `{"ranked": [...]}` to `/output/<id>.out`.

Approach: project each established game's 30-day visits from its recent daily level, a damped log-growth trend, and a retention factor (favorites share, session length), resetting one-day spikes that fade to the game's ordinary level; score brand-new launches separately on capped launch level; read the week kind (viral / normal / quiet / no-breakout) from the platform-wide drift to set list length and strictness. Single-file TypeScript, no dependencies, deterministic.
