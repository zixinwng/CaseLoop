// Domain actions register themselves here as they land. The command layer
// itself stays domain-agnostic.
import {
  confirmAttributionAction,
  listAttributionsAction,
  rejectAttributionAction,
  runAttributionAction,
  submitAttributionAction,
} from "./attribution";
import {
  createCaseAction,
  getCaseAction,
  listCasesAction,
  transitionCaseAction,
  updateCaseAction,
} from "./case";
import {
  getClusterAction,
  listClustersAction,
  mergeClustersAction,
  pushClusterAction,
  reclusterAction,
  runClusterAttributionAction,
  splitClusterAction,
  updateClusterAction,
} from "./cluster";
import { dashboardSummaryAction } from "./dashboard";
import {
  caseExportAction,
  caseStatsByVariantAction,
  caseSummaryAction,
} from "./case-reporting";
import { importCasesAction, ingestCasesAction } from "./ingest";
import {
  createSisterLinkAction,
  deleteSisterLinkAction,
  listSisterLinksAction,
  updateSisterLinkAction,
} from "./sister-link";
import {
  createConnectorAction,
  deleteConnectorAction,
  listConnectorsAction,
  testConnectorAction,
  updateConnectorAction,
} from "./connector";
import {
  createLlmProviderAction,
  deleteLlmProviderAction,
  listLlmProvidersAction,
  testLlmProviderAction,
  updateLlmProviderAction,
} from "./llm-provider";
import {
  disableMemberAction,
  inviteMemberAction,
  listMembersAction,
  resetMemberPasswordAction,
  updateMemberAction,
} from "./member";
import { getPlaybookAction, updatePlaybookAction } from "./playbook";
import { qjSyncAction } from "./qj";
import {
  captureSnapshotAction,
  getSnapshotAction,
  listSnapshotsAction,
} from "./snapshot";
import {
  createTokenAction,
  listTokensAction,
  revokeTokenAction,
} from "./token";
import { listTrustAction, setTrustAction } from "./trust";
import { registerAction } from "./registry";

registerAction(createTokenAction);
registerAction(listTokensAction);
registerAction(revokeTokenAction);
registerAction(inviteMemberAction);
registerAction(listMembersAction);
registerAction(updateMemberAction);
registerAction(resetMemberPasswordAction);
registerAction(disableMemberAction);
registerAction(createCaseAction);
registerAction(listCasesAction);
registerAction(getCaseAction);
registerAction(updateCaseAction);
registerAction(transitionCaseAction);
registerAction(ingestCasesAction);
registerAction(importCasesAction);
registerAction(qjSyncAction);
registerAction(listClustersAction);
registerAction(getClusterAction);
registerAction(updateClusterAction);
registerAction(mergeClustersAction);
registerAction(splitClusterAction);
registerAction(reclusterAction);
registerAction(runClusterAttributionAction);
registerAction(pushClusterAction);
registerAction(dashboardSummaryAction);
registerAction(listSisterLinksAction);
registerAction(createSisterLinkAction);
registerAction(updateSisterLinkAction);
registerAction(deleteSisterLinkAction);
registerAction(caseSummaryAction);
registerAction(caseExportAction);
registerAction(caseStatsByVariantAction);
registerAction(submitAttributionAction);
registerAction(confirmAttributionAction);
registerAction(rejectAttributionAction);
registerAction(runAttributionAction);
registerAction(listAttributionsAction);
registerAction(createConnectorAction);
registerAction(listConnectorsAction);
registerAction(updateConnectorAction);
registerAction(deleteConnectorAction);
registerAction(testConnectorAction);
registerAction(createLlmProviderAction);
registerAction(listLlmProvidersAction);
registerAction(updateLlmProviderAction);
registerAction(deleteLlmProviderAction);
registerAction(testLlmProviderAction);
registerAction(captureSnapshotAction);
registerAction(listSnapshotsAction);
registerAction(getSnapshotAction);
registerAction(listTrustAction);
registerAction(setTrustAction);
registerAction(getPlaybookAction);
registerAction(updatePlaybookAction);

export * from "./types";
export * from "./registry";
export * from "./dispatch";
