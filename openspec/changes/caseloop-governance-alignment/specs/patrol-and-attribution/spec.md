# Spec Delta

## REMOVED Requirements

### Requirement: Automated search patrol engine
**Reason**: Automated periodic search relevance evaluation and rule-hit detection duplicate QueryJudge's core responsibility ("度量与发现层") and cause architectural boundary drift.
**Migration**: Schedule periodic query-set evaluations in QueryJudge and ingest low-score queries into CaseLoop via `case.syncAndCluster` or QueryJudge eval-complete webhooks.
