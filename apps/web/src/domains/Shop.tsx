import {useEffect,useId,useRef,useState} from 'react';
import {buyItem,currentShop,itemGlyph,itemName,onShopChanged,placeDecorations,purchaseBlock,refreshShop,toggleEquipped,type ShopItemId,type ShopView} from './shop-model';

const date=new Intl.DateTimeFormat('fr-FR',{dateStyle:'medium'});

/** The page's shared shop view: follows changes made by any card, reloads when the tab comes back. */
function useShop(){
  const [view,setView]=useState<ShopView|null>(currentShop()),[error,setError]=useState(''),[attempt,setAttempt]=useState(0);
  useEffect(()=>{
    let live=true;setError('');
    void refreshShop().then(()=>{if(live)setError('');})
      .catch(cause=>{if(live&&!currentShop())setError(cause instanceof Error?cause.message:'Boutique indisponible.');});
    return ()=>{live=false;};
  },[attempt]);
  useEffect(()=>onShopChanged(setView),[]);
  useEffect(()=>{
    const refresh=()=>{if(document.visibilityState==='visible')setAttempt(n=>n+1);};
    document.addEventListener('visibilitychange',refresh);
    return ()=>document.removeEventListener('visibilitychange',refresh);
  },[]);
  return {view,error,retry:()=>setAttempt(n=>n+1)};
}

/**
 * E14-US11 and E14-US12: coins earned by real learning, and a shop of cosmetic items bought with them. E14-US13: owned
 * items can be placed in the learner's space (and on the progress map), up to a small limit.
 */
export function Shop(){
  const id=useId();
  const {view,error,retry}=useShop();
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const pending=useRef<AbortController|null>(null);
  useEffect(()=>()=>pending.current?.abort(),[]);
  async function act(work:(signal:AbortSignal)=>Promise<ShopView>,done:string){
    if(pending.current)return;
    const c=new AbortController();pending.current=c;setBusy(true);setMessage('');
    try{await work(c.signal);if(!c.signal.aborted)setMessage(done);}
    catch(cause){if(!c.signal.aborted){setMessage(cause instanceof Error?cause.message:'Action impossible.');retry();}}
    finally{if(pending.current===c){pending.current=null;if(!c.signal.aborted)setBusy(false);}}
  }
  const toggle=(itemId:ShopItemId)=>{
    if(!view)return;
    const next=toggleEquipped(view.equipped,itemId,view.maxEquipped);
    if(!next){setMessage('Tu peux placer '+view.maxEquipped+' objets au plus : retires-en un d’abord.');return;}
    void act(signal=>placeDecorations(next,signal),(next.includes(itemId)?'Placé dans ton espace : ':'Rangé : ')+itemName(itemId)+'.');
  };
  return <section className="domains-card learning-shop" aria-labelledby={id} aria-busy={busy}>
    <h2 id={id}>Pièces et boutique</h2>
    {!view&&!error&&<p role="status">Chargement de la boutique…</p>}
    {error&&<div role="alert"><p>{error}</p><button type="button" onClick={retry}>Réessayer</button></div>}
    {view&&<>
      <p><strong>{Math.max(0,view.balance)} pièce{Math.max(0,view.balance)>1?'s':''}</strong> à dépenser · {view.earned} gagnée{view.earned>1?'s':''} · {view.spent} dépensée{view.spent>1?'s':''}</p>
      {view.balance<0&&<p>Des notions supprimées ont retiré des pièces : ton solde est de {view.balance}, et chaque achat coûtera son prix plus {-view.balance} pièce{-view.balance>1?'s':''}. Tes objets restent à toi.</p>}
      <details><summary>Comment gagner des pièces</summary>
        <table><caption>Règles des pièces</caption>
          <thead><tr><th scope="col">Action</th><th scope="col">Pièces</th><th scope="col">Nombre</th><th scope="col">Gagné</th></tr></thead>
          <tbody>{view.rules.map(rule=><tr key={rule.id}><th scope="row">{rule.label}</th><td>+{rule.points}</td><td>{rule.count}</td><td>{rule.coins}</td></tr>)}</tbody>
        </table>
        <p>Les pièces viennent des mêmes actions réelles que les XP. Les objets de la boutique sont décoratifs : ils ne changent ni tes points, ni tes scores, ni tes révisions.</p>
      </details>
      {message&&<p role="status">{message}</p>}
      <h3>Boutique</h3>
      <ul className="shop-items">{view.catalog.map(item=>{
        const block=purchaseBlock(view,item);
        return <li key={item.id}>
          <span className="shop-glyph" aria-hidden="true">{itemGlyph(item.id)}</span>
          <span><strong>{itemName(item.id)}</strong> · {item.price} pièces</span>
          {item.owned?<span>Acheté{item.boughtAt?' le '+date.format(new Date(item.boughtAt)):''}</span>
            :<button type="button" disabled={busy||!!block} onClick={()=>void act(signal=>buyItem(item.id,signal),'Achat fait : '+itemName(item.id)+'. Coche-le ci-dessous pour décorer ton espace.')}>
              Acheter{block?' ('+block.toLowerCase()+')':''}</button>}
        </li>;
      })}</ul>
      <h3>Mes décorations</h3>
      {!view.catalog.some(item=>item.owned)?<p>Achète un objet pour décorer ton espace et ta carte de progression.</p>:<>
        <p>Coche jusqu’à {view.maxEquipped} objets : ils s’affichent en haut de Progrès, de Mon espace et sur la carte de progression.</p>
        <ul className="shop-owned">{view.catalog.filter(item=>item.owned).map(item=><li key={item.id}><label>
          <input type="checkbox" disabled={busy} checked={view.equipped.includes(item.id)} onChange={()=>toggle(item.id)}/>
          {' '}<span aria-hidden="true">{itemGlyph(item.id)}</span> {itemName(item.id)}
        </label></li>)}</ul>
      </>}
    </>}
  </section>;
}

/** E14-US13: the decorations placed by the learner, shown in their space or on the map. Nothing when none is placed. */
export function Decorations({where}:{where:string}){
  const {view}=useShop();
  if(!view?.equipped.length)return null;
  return <ul className="decorations" aria-label={'Décorations de '+where}>
    {view.equipped.map(item=><li key={item} title={itemName(item)}><span aria-hidden="true">{itemGlyph(item)}</span><span className="visually-hidden">{itemName(item)}</span></li>)}
  </ul>;
}
