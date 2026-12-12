// Current classification uses the same pinned public reader as window checks.
// It reports evidence only; it never approves or alters a release gate.
import {OUTBOX_WINDOW_SQL,outboxClassificationSQL} from './agent-public-historical-outbox-classification.mjs';
import {wsWindowReadonlyCommand} from './qq-websocket-window-readonly.mjs';
export {outboxClassificationSQL,collectOutboxClassification} from './agent-public-historical-outbox-classification.mjs';
export function wsOutboxReadonlyCommand(){return wsWindowReadonlyCommand({view:'outbox'});}
export const CURRENT_OUTBOX_CLASSIFICATION_SQL=outboxClassificationSQL(OUTBOX_WINDOW_SQL);
