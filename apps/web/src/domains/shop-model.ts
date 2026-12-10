import {domainRequest} from './domain-model.ts';

/** E14-US11 to E14-US13: what /api/shop returns. Coins are derived from activity; purchases and placements are kept. */
export type ShopItemId='plant'|'pennant'|'frame'|'lamp'|'banner'|'trophy-shelf';
export type ShopView={
  model:'shop-v1';earned:number;spent:number;balance:number;maxEquipped:number;equipped:ShopItemId[];
  rules:Array<{id:string;label:string;points:number;count:number;coins:number}>;
  catalog:Array<{id:ShopItemId;price:number;owned:boolean;boughtAt?:string}>;
};
export const shopItems:Record<ShopItemId,{name:string;glyph:string}>={
  plant:{name:'Plante verte',glyph:'🪴'},pennant:{name:'Fanion',glyph:'🚩'},frame:{name:'Cadre doré',glyph:'🖼️'},
  lamp:{name:'Lampe de lecture',glyph:'💡'},banner:{name:'Bannière étoilée',glyph:'🌟'},'trophy-shelf':{name:'Étagère à trophées',glyph:'🏆'},
};
export const itemName=(id:string)=>shopItems[id as ShopItemId]?.name??'Objet inconnu';
export const itemGlyph=(id:string)=>shopItems[id as ShopItemId]?.glyph??'❔';

/** Why an item cannot be bought now, or null when it can. */
export function purchaseBlock(view:Pick<ShopView,'balance'>,item:{price:number;owned:boolean}):string|null{
  if(item.owned)return 'Déjà acheté';
  // Same count as the server: a negative balance (coins taken back by deleted notions) adds to the price.
  const missing=item.price-view.balance;
  return missing>0?'Il te manque '+missing+' pièce'+(missing>1?'s':''):null;
}
/** The placed decorations after switching one item on or off, or null when the limit is reached. */
export function toggleEquipped(equipped:readonly ShopItemId[],id:ShopItemId,max:number):ShopItemId[]|null{
  if(equipped.includes(id))return equipped.filter(item=>item!==id);
  return equipped.length>=max?null:[...equipped,id];
}

/** Fired on window after each change, so the shop and the decorations shown elsewhere on the page agree. */
export const shopChangedEvent='knowledge:shop-changed';
// One view shared by every card of the page: a read started before a purchase or a placement never overwrites it,
// and cards mounted together share a single request.
let shared:ShopView|null=null,changes=0,loading:Promise<ShopView>|null=null;
const changed=(view:ShopView)=>{
  shared=view;changes++;
  if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent<ShopView>(shopChangedEvent,{detail:view}));
  return view;
};
export function onShopChanged(callback:(view:ShopView)=>void){
  const listener=(event:Event)=>callback((event as CustomEvent<ShopView>).detail);
  window.addEventListener(shopChangedEvent,listener);
  return ()=>window.removeEventListener(shopChangedEvent,listener);
}
/** The shared view, read again from the server; resolves with the newest view known. */
export function refreshShop():Promise<ShopView>{
  if(loading)return loading;
  const before=changes;
  loading=domainRequest<ShopView>('/api/shop',new AbortController().signal).then(view=>{
    if(changes===before)changed(view);
    return shared!;
  }).finally(()=>{loading=null;});
  return loading;
}
export const currentShop=()=>shared;
export const buyItem=async(itemId:ShopItemId,signal:AbortSignal)=>changed(await domainRequest<ShopView>('/api/shop/purchases',signal,'POST',{itemId}));
export const placeDecorations=async(equipped:ShopItemId[],signal:AbortSignal)=>changed(await domainRequest<ShopView>('/api/shop/decorations',signal,'PUT',{equipped}));
