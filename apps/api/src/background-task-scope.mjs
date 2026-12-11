// A service owns its timers; this scope owns admission and draining of callbacks.
export function createBackgroundTaskScope(){
 let accepting=true,draining=null;const active=new Set();
 const remove=task=>active.delete(task);
 return Object.freeze({
  get accepting(){return accepting;},
  run(action){
   if(!accepting)return Promise.resolve();
   const task=Promise.resolve().then(action);active.add(task);task.then(()=>remove(task),()=>remove(task));return task;
  },
  resume(){if(draining)throw Object.assign(Error('BACKGROUND_DRAIN_IN_PROGRESS'),{code:'BACKGROUND_DRAIN_IN_PROGRESS'});accepting=true;},
  stop(){
   accepting=false;
   if(draining)return draining;
   draining=Promise.allSettled([...active]).then(results=>{const rejected=results.filter(r=>r.status==='rejected');if(rejected.length)throw new AggregateError(rejected.map(r=>r.reason),'BACKGROUND_DRAIN_FAILED');}).finally(()=>{draining=null;});
   return draining;
  },
 });
}
