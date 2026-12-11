import {officialToolCapabilities} from '../../agent-capabilities/src/public-index.mjs';
const publicToolRoutes=new Set(officialToolCapabilities.map(tool=>tool.launch.route));
export function validAgentNavigation(action) {
  return action?.kind==='navigate'&&typeof action.capabilityId==='string'
    &&typeof action.route==='string'&&(!action.route.startsWith('/tools/')||publicToolRoutes.has(action.route))&&/^\/(?:(?:works|play)\/[A-Za-z0-9._~-]+|tools\/[a-z0-9-]+|apps\/change-radar|learn(?:\/[a-z0-9-]+)?|discover\/c\/[A-Za-z0-9._~-]+)$/.test(action.route);
}
