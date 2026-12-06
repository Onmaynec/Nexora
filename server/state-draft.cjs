"use strict";

// Large collections are cloned only when a legacy mutator actually accesses
// them. Reads inside a mutator must remain isolated too, since nested records
// can be modified. Do not use shared rows in a mutable draft.
const HEAVY_COLLECTIONS = Object.freeze(["messages","events","notificationEvents","reactions","messageEdits","files","voiceListens","messageBookmarks"]);

function createStateDraft(state) {
  const ordinary={...state};
  for(const name of HEAVY_COLLECTIONS) delete ordinary[name];
  const draft=structuredClone(ordinary);
  const values=new Map();
  for(const name of HEAVY_COLLECTIONS) {
    Object.defineProperty(draft,name,{
      enumerable:true,configurable:true,
      get(){
        if(!values.has(name)) values.set(name,structuredClone(state[name]));
        return values.get(name);
      },
      set(value){values.set(name,value);},
    });
  }
  return {
    draft,
    finish(){
      for(const name of HEAVY_COLLECTIONS){
        // Support a mutator deleting/redefining a property as well.
        const descriptor=Object.getOwnPropertyDescriptor(draft,name);
        if(!descriptor?.get) continue;
        Object.defineProperty(draft,name,{
          enumerable:true,configurable:true,writable:true,
          value:values.has(name)?values.get(name):state[name],
        });
      }
      return draft;
    },
  };
}

module.exports={createStateDraft,HEAVY_COLLECTIONS};
