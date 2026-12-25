---
name: feedback_publish_gate_needs_outcome_watch
description: A gate that blocks publishing must be judged on the upstream package too, and watched by how much it blocks; green cron runs said nothing while a quarter of the catalogue stopped publishing.
applies_when_message: adding or changing a depup publish check, smoke test or gate, or saying the factory is healthy
enforced_by: scripts/factory-health.mjs
---

From 2026-10-09 the smoke test blocked publishing. 641 of 2,381 packages failed
it and cron stayed green until 2026-12-24.

- Judge a check by what the change broke: run it on the untouched upstream too.
- Healthy means packages publish, not that runs pass:
  `node scripts/factory-health.mjs`.
