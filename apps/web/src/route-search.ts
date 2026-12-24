// What each page accepts in its address. Kept out of the pages, so the router can read an address before loading its page.
export type RevisionTab='aujourdhui'|'planning'|'sur-mesure'|'historique';
export const revisionTabs:readonly RevisionTab[]=['aujourdhui','planning','sur-mesure','historique'];

export type NotionTab='exercer'|'liens'|'notes'|'generer';
export const notionTabs:readonly NotionTab[]=['exercer','liens','notes','generer'];

export type SettingsSection='apparence'|'apprentissage'|'revision'|'espace'|'avance';
export const settingsSections:readonly SettingsSection[]=['apparence','apprentissage','revision','espace','avance'];

export type LibraryTab='cours'|'documents';
export const readLibrarySearch=(raw:Record<string,unknown>):{tab?:'documents'}=>raw.tab==='documents'?{tab:'documents'}:{};

export type ProgressTab='chemin'|'badges'|'boutique'|'historique';
export const readProgressSearch=(raw:Record<string,unknown>):{tab?:ProgressTab;courseId?:string}=>({
  ...(raw.tab==='badges'||raw.tab==='boutique'||raw.tab==='historique'?{tab:raw.tab}:{}),
  ...(typeof raw.courseId==='string'&&/^[a-f0-9-]{36}$/.test(raw.courseId)?{courseId:raw.courseId}:{}),
});
