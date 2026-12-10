import {randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,mkdir,open,realpath,rename,rm} from 'node:fs/promises';
import type {IncomingMessage} from 'node:http';
import {join} from 'node:path';
import {ApiError} from './model.ts';

/**
 * E14-US11 to E14-US13: coins, a cosmetic shop and decorations.
 *
 * Coins are derived from the same real activity as the XP (never stored): the shop only keeps what was bought and
 * which decorations are placed. The balance is earned minus spent; if earned coins fall (a notion deleted), the balance
 * can drop below zero and nothing more can be bought until it is positive again, but nothing bought is taken back.
 */
export const coinRules=[
  {id:'exercise',label:'Exercice de révision terminé',points:1},
  {id:'success',label:'Réponse juste ou rappel « Retenu » (bonus)',points:1},
  {id:'read',label:'Notion marquée comme lue',points:1},
  {id:'mastered',label:'Notion « maîtrisée » ou « avancée »',points:5},
  {id:'boss',label:'Boss de chapitre vaincu (une fois par chapitre)',points:20},
] as const;
export type CoinRuleId=typeof coinRules[number]['id'];
/** Cosmetic items only: none changes a rule, a score or a review. */
export const shopCatalog=[
  {id:'plant',price:20},{id:'pennant',price:25},{id:'frame',price:30},
  {id:'lamp',price:40},{id:'banner',price:50},{id:'trophy-shelf',price:80},
] as const;
export type ShopItemId=typeof shopCatalog[number]['id'];
export const maxEquipped=3;
/** `itemId` may name an item no longer sold: it still counts in what was spent. */
type Purchase={itemId:string;price:number;at:string};
type ShopState={purchases:Purchase[];equipped:ShopItemId[]};
const maxPurchases=200;

const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const item=(value:unknown):value is ShopItemId=>typeof value==='string'&&shopCatalog.some(entry=>entry.id===value);
const unreadable=()=>new ApiError(422,'SHOP_UNREADABLE','Les achats enregistrés sont illisibles. Rien n’a été modifié.');
const writes=new Map<string,Promise<void>>();

export function readShopState(value:unknown):ShopState{
  if(!record(value)||!Array.isArray(value.purchases)||!Array.isArray(value.equipped)||value.purchases.length>maxPurchases||
    value.equipped.length>maxEquipped)throw unreadable();
  const purchases=value.purchases.map(entry=>{
    if(!record(entry)||typeof entry.itemId!=='string'||!entry.itemId||entry.itemId.length>60||typeof entry.price!=='number'||
      !Number.isSafeInteger(entry.price)||entry.price<0||typeof entry.at!=='string'||!Number.isFinite(Date.parse(entry.at)))throw unreadable();
    return {itemId:entry.itemId,price:entry.price,at:entry.at};
  });
  const owned=new Set(purchases.map(entry=>entry.itemId));
  if(owned.size!==purchases.length||!value.equipped.every(id=>typeof id==='string'&&owned.has(id))||new Set(value.equipped).size!==value.equipped.length)
    throw unreadable();
  // An item withdrawn from the catalog stays bought (and counted) but can no longer be shown.
  return {purchases,equipped:value.equipped.filter(item)};
}

export async function makeShopStore(dataDir:string){
  const dir=join(await realpath(dataDir),'shop');
  await mkdir(dir,{recursive:true,mode:0o700});
  const info=await lstat(dir);
  if(!info.isDirectory()||(info.mode&0o077)!==0||(process.getuid&&info.uid!==process.getuid()))throw unreadable();
  const path=join(dir,'shop.json');
  async function get():Promise<ShopState>{
    try{
      const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      try{
        const stat=await handle.stat();
        if(!stat.isFile()||stat.size>16*1024||(stat.mode&0o077)!==0||(process.getuid&&stat.uid!==process.getuid()))throw unreadable();
        return readShopState(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await handle.readFile())));
      }finally{await handle.close();}
    }catch(error){if(record(error)&&error.code==='ENOENT')return {purchases:[],equipped:[]};throw unreadable();}
  }
  /** Runs `change` on the current state, one change at a time, and saves what it returns (or nothing if unchanged). */
  async function update(change:(current:ShopState)=>Promise<ShopState>){
    const pending=(writes.get(path)??Promise.resolve()).then(async()=>{
      const current=await get(),next=await change(current);
      if(next===current)return current;
      const temp=join(dir,'.shop-'+randomUUID());
      try{
        const handle=await open(temp,'wx',0o600);
        try{await handle.writeFile(JSON.stringify(next));await handle.sync();}finally{await handle.close();}
        await rename(temp,path);
      }finally{await rm(temp,{force:true});}
      return next;
    });
    const tail=pending.then(()=>{},()=>{});writes.set(path,tail);
    try{return await pending;}finally{if(writes.get(path)===tail)writes.delete(path);}
  }
  return {get,update};
}
export type ShopStore=Awaited<ReturnType<typeof makeShopStore>>;

type Options={
  /** Opened on first use, so a shop folder problem only affects the shop routes. */
  store:()=>Promise<ShopStore>;
  /** The XP rule counts (`/api/progress/xp`): coins follow the same real activity. */
  counts:()=>Promise<Array<{id:string;count:number}>>;
  readBody:(req:IncomingMessage)=>Promise<Buffer>;
};

/**
 * `GET /api/shop`: balance, coin rules, catalog and placed decorations. `POST /api/shop/purchases` with `{itemId}` buys
 * an item once. `PUT /api/shop/decorations` with `{equipped: itemId[]}` places up to 3 owned items in the learner's space.
 */
export function makeShop({store:openStore,counts,readBody}:Options){
  let opened:Promise<ShopStore>|null=null;
  const store={
    get:async()=>(await (opened??=openStore().catch(error=>{opened=null;throw error;}))).get(),
    update:async(change:Parameters<ShopStore['update']>[0])=>(await (opened??=openStore().catch(error=>{opened=null;throw error;}))).update(change),
  };
  async function view(state?:ShopState){
    const current=state??await store.get();
    const byId=new Map((await counts()).map(rule=>[rule.id,rule.count]));
    const rules=coinRules.map(rule=>{const count=byId.get(rule.id)??0;return {...rule,count,coins:count*rule.points};});
    const earned=rules.reduce((sum,rule)=>sum+rule.coins,0),spent=current.purchases.reduce((sum,entry)=>sum+entry.price,0);
    const owned=new Map(current.purchases.map(entry=>[entry.itemId,entry]));
    return {model:'shop-v1' as const,earned,spent,balance:earned-spent,rules,maxEquipped,equipped:current.equipped,
      catalog:shopCatalog.map(entry=>({...entry,owned:owned.has(entry.id),...(owned.has(entry.id)?{boughtAt:owned.get(entry.id)!.at}:{})}))};
  }
  const json=async(req:IncomingMessage)=>{
    if(!/^application\/json(?:\s*;|$)/iu.test(req.headers['content-type']??''))throw new ApiError(415,'JSON_REQUIRED','Envoie la demande au format JSON.');
    try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await readBody(req))) as unknown;}
    catch(error){if(error instanceof ApiError)throw error;return null;}
  };
  return async(req:IncomingMessage)=>{
    const url=req.url??'';
    if(url==='/api/shop'||url.startsWith('/api/shop?')){
      if(req.method!=='GET')return null;
      if(url!=='/api/shop')throw new ApiError(400,'INVALID_SHOP_REQUEST','La boutique ne prend pas de paramètre.');
      return await view();
    }
    if(url==='/api/shop/purchases'&&req.method==='POST'){
      const body=await json(req);
      if(!record(body)||Object.keys(body).length!==1||!item(body.itemId))
        throw new ApiError(400,'INVALID_SHOP_REQUEST','Choisis un objet de la boutique.');
      const itemId=body.itemId,entry=shopCatalog.find(candidate=>candidate.id===itemId)!;
      const saved=await store.update(async current=>{
        if(current.purchases.some(purchase=>purchase.itemId===itemId))
          throw new ApiError(409,'ITEM_ALREADY_OWNED','Tu as déjà cet objet : place-le dans ton espace.');
        const {balance}=await view(current);
        if(balance<entry.price)
          throw new ApiError(409,'NOT_ENOUGH_COINS','Il te manque '+(entry.price-balance)+' pièce'+(entry.price-balance>1?'s':'')+' pour cet objet.');
        return {...current,purchases:[...current.purchases,{itemId,price:entry.price,at:new Date().toISOString()}]};
      });
      return await view(saved);
    }
    if(url==='/api/shop/decorations'&&req.method==='PUT'){
      const body=await json(req);
      if(!record(body)||Object.keys(body).length!==1||!Array.isArray(body.equipped)||body.equipped.length>maxEquipped||
        !body.equipped.every(item)||new Set(body.equipped).size!==body.equipped.length)
        throw new ApiError(400,'INVALID_DECORATIONS','Place au plus '+maxEquipped+' objets différents de la boutique.');
      const equipped=body.equipped as ShopItemId[];
      const saved=await store.update(async current=>{
        if(!equipped.every(id=>current.purchases.some(purchase=>purchase.itemId===id)))
          throw new ApiError(409,'ITEM_NOT_OWNED','Achète d’abord cet objet dans la boutique.');
        return current.equipped.join('|')===equipped.join('|')?current:{...current,equipped};
      });
      return await view(saved);
    }
    return null;
  };
}
