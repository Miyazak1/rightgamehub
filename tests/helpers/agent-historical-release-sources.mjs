// Test adapter for inert, fixed historical source text. No executable host module is imported.
import fs from 'node:fs';
import {readHistoricalReleaseSource as readFixedSource,HISTORICAL_RELEASE_FIXTURE} from '../../scripts/agent-public-historical-release-source-fixtures.mjs';
export {HISTORICAL_RELEASE_FIXTURE};
const readFixture=()=>fs.readFileSync(new URL('../../'+HISTORICAL_RELEASE_FIXTURE,import.meta.url),'utf8');
export const readHistoricalReleaseSource=(path,{read=readFixture}={})=>readFixedSource(path,{read});
