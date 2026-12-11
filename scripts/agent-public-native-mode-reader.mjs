// Fixed native-mode view of the shared caller-scoped Compose model reader.
import {PublicComposeModelReviewReader} from './agent-public-compose-model-reader.mjs';
export class PublicNativeModeReviewReader extends PublicComposeModelReviewReader {
 constructor(record,{run,env}={}){super(record,{run,env,allowBase:false,overlays:['mode.json']});}
 model(role,overlay='mode.json'){if(overlay!=='mode.json')throw Error('EXACT_MODE_COMPOSE_REFERENCE_REQUIRED');return super.model(role,overlay);}
 captureRole(role,overlay='mode.json'){return super.captureRole(role,overlay);}
}
