# Spec Delta

## REMOVED Requirements

### Requirement: Built-in rule replay and QueryJudge regression orchestrator
**Reason**: Rule replay / sandbox preview belongs to RulePilot ("策略与干预层"), and offline relevance evaluation belongs to QueryJudge ("度量与发现层"). Maintaining a custom QJ polling state machine inside CaseLoop creates redundant cross-service coupling.
**Migration**: Use RulePilot's sandbox simulation (`ruleset.simulate`) for rule diffing, TrafficLab for online AB verification, and QueryJudge directly for post-rollout offline baseline checks.
