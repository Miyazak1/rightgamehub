// QA command options only. No production updater or arbitrary command input.
export function parseHandoverFixtureFlags(args){
 const fail=()=>{throw Error('PUBLIC_HANDOVER_FIXTURE_FLAGS_INVALID');};if(!Array.isArray(args)||args.some(x=>typeof x!=='string'))fail();
 const result={lostRelease:false,lostSchema:false,legacyFixture:null,unadoptedLegacy:false};
 for(let i=0;i<args.length;i++){
  if(args[i]==='--lost-release-reply'){if(result.lostRelease)fail();result.lostRelease=true;}
  else if(args[i]==='--lost-schema-reply'){if(result.lostSchema)fail();result.lostSchema=true;}
  else if(['--legacy-source','--unadopted-legacy-source'].includes(args[i])){if(result.legacyFixture!==null||!args[i+1]||args[i+1].startsWith('--'))fail();result.unadoptedLegacy=args[i]==='--unadopted-legacy-source';result.legacyFixture=args[++i];}
  else fail();
 }
 if(result.lostRelease&&result.lostSchema)fail();return Object.freeze(result);
}
