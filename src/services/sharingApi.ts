import { API_BASE } from './api';
import { questionListCache } from './listCache';

export type Collection = {
  id:string; title:string; description:string; public_name:string;
  lifecycle:'draft'|'active'|'suspended'|'deleted';
  visibility:'restricted'|'link'|'public'; listed:number;
  show_shared_ink:number; show_shared_notes:number; row_version:number;
  allow_reshare?:number;
  role?:'owner'|'contributor'; can_contribute?:boolean; is_owner?:boolean; item_count?:number;
  pending_owner_transfer?:number; contributor_count?:number; is_subscribed?:number;
};
export type CollectionEntry = {
  id:string; display_order:number; title:string|null; topic_id:string|null; keywords:string|null;
  content_seq:number; shared_seq:number; provider_name:string|null;
  saved_id:string|null; is_read:number; is_new_scope:number; contributor_id:string;
  latest_add_event_seq:number|null; is_liked?:number; is_starred?:number; source_item_id?:string; is_subscribed?:number; question_text?:string|null;
};
export type SharedLayer = {
  is_source?:boolean;has_draw?:boolean;legacy_source?:boolean;
  id:string; user_id:string; author_display:string; draw_asset_id:string|null;
  draw_seq:number; typed_notes:string|null; notes_seq:number;
};
export type SavedDetail = {
  capabilities?:{can_create_share:boolean};
  saved:{id:string;entry_id:string;status:string;personal_topic_id:string|null;
    classification_state?:'ready'|'pending'|'failed'|'manual';
    review_count:number;row_version:number;current_snapshot_id:string;starred?:number};
  snapshot:{id:string;source_title:string;source_label:string|null;source_tags:string|null;
    source_topic_label:string|null;collection_title:string;provider_public_name:string;
    source_content_seq:number;source_shared_seq:number};
  layers:{layer_origin_key:string;author_display:string;draw_asset_id:string|null;
    typed_notes:string|null}[];
  workspace:{id:string;draw_asset_id:string|null;draw_seq:number;typed_notes:string;
    notes_seq:number;canvas_geometry:string|null};
  source:{available:boolean};
};
export class SharingApiError extends Error {
  constructor(public status:number,public code:string,message:string){super(message);}
}
export async function sharingApi<T>(path:string,method='GET',body?:unknown,signal?:AbortSignal,options?:{headers?:Record<string,string>;invalidateQuestions?:boolean}):Promise<T>{
  const response=await fetch(`${API_BASE}${path}`,{method,credentials:'include',cache:'no-store',signal,
    headers:{...options?.headers,...(body===undefined?{}:{'Content-Type':'application/json'})},
    body:body===undefined?undefined:JSON.stringify(body)});
  const payload=await response.json().catch(()=>({})) as
    {error?:{code?:string;message?:string};message?:string};
  if(!response.ok) throw new SharingApiError(response.status,payload.error?.code||'REQUEST_FAILED',
    payload.error?.message||payload.message||'操作失敗');
  if(options?.invalidateQuestions!==false&&!['GET','HEAD'].includes(method.toUpperCase()))questionListCache.invalidate();
  return payload as T;
}
export const imageUrl=(collectionId:string,entryId:string)=>
  `${API_BASE}/collections/${encodeURIComponent(collectionId)}/items/${encodeURIComponent(entryId)}/image`;
export const savedImageUrl=(savedId:string)=>
  `${API_BASE}/saved/${encodeURIComponent(savedId)}/image`;
