import { useEffect, useState } from 'react';
import { assetUrl } from './site';
import type { Lang } from './i18n/dict';
import type { StaticDataset } from '@/types';
import { runDatasetQuery, type DatabaseQuery } from './datasetQuery';

const loads=new Map<Lang,Promise<StaticDataset>>();
export function loadDataset(lang:Lang):Promise<StaticDataset> {
  let pending=loads.get(lang);
  if(!pending){
    pending=fetch(assetUrl(`/data/${lang}.json`)).then(async response=>{
      if(!response.ok)throw new Error(`Dataset HTTP ${response.status}`);
      const data=await response.json() as StaticDataset;
      if(!Array.isArray(data.events)||!Array.isArray(data.topics))throw new Error('Invalid public dataset');
      return data;
    }).catch(error=>{loads.delete(lang);throw error;});
    loads.set(lang,pending);
  }
  return pending;
}
export function useDatasetQuery<T>(query:DatabaseQuery):{data:T|null;error:string|null} {
  const key=JSON.stringify(query);
  const [state,setState]=useState<{key:string;data:T|null;error:string|null}>({key,data:null,error:null});
  useEffect(()=>{
    let cancelled=false;
    const request=JSON.parse(key) as DatabaseQuery;
    loadDataset(request.lang).then(dataset=>runDatasetQuery(dataset,request)).then(data=>{
      if(!cancelled)setState({key,data:data as T,error:null});
    }).catch(error=>{if(!cancelled)setState({key,data:null,error:String(error)});});
    return()=>{cancelled=true;};
  },[key]);
  return state.key===key?state:{data:null,error:null};
}
