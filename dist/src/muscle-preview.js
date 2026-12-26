import { MUSCLES } from './import/catalog.js';
                                                 

                       
               
               
 

                                           
                  
 

                      
                 
                     
                  
                       
 

                                
               
                        
                          
 

/** Describe the remaining slots of the current plan, with any swaps already applied. */
export function plannedMuscles(
  slots                                                      ,
  logged                                                             ,
  nameOf                        ,
)                {
  const done = new Map                ();
  for (const set of logged) {
    if (set.slotKey && set.kind === 'work' && set.completed)
      done.set(set.slotKey, (done.get(set.slotKey) ?? 0) + 1);
  }

  const byLift = new Map                ();
  for (const slot of slots) {
    const sets = slot.sets - (done.get(slot.key) ?? 0);
    if (sets <= 0) continue;
    const name = nameOf(slot.exerciseId);
    byLift.set(name, (byLift.get(name) ?? 0) + sets);
  }

  const muscles = new Map                    ();
  const unmapped                = [];
  let total = 0;
  for (const [name, sets] of byLift) {
    total += sets;
    if (!Object.hasOwn(MUSCLES, name)) {
      unmapped.push({ name, sets });
      continue;
    }
    for (const [muscle, share] of Object.entries(MUSCLES[name] )) {
      const plan = muscles.get(muscle) ?? { muscle, directSets: 0, credits: 0, lifts: [] };
      const direct = share === 1;
      if (direct) plan.directSets += sets;
      plan.credits += sets * share;
      plan.lifts.push({ name, sets, direct });
      muscles.set(muscle, plan);
    }
  }
  return {
    sets: total,
    muscles: [...muscles.values()].sort((a, b) => b.directSets - a.directSets || b.credits - a.credits || a.muscle.localeCompare(b.muscle)),
    unmapped,
  };
}
