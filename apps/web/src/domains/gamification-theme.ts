/**
 * E14-US07 and E14-US08: the gamification universe chosen by the learner. A theme changes the words around the
 * rewards (grades, badges, boss, quests, intro line), never the rules: the same actions earn the same points.
 */
export type GamificationTheme='classic'|'adventure'|'space'|'garden';
export type ThemeWords={
  name:string;
  /** One line shown under the points that sets the scene. */
  story:string;
  /** Grade names from level 0 upward; the last one is kept beyond the ladder. */
  grades:readonly string[];
  /** One grade every this many levels. */
  gradeEvery:number;
  boss:string;
  bossesBeaten:string;
  bossWon:string;
  /** E14-US10: the progress map's title and the name of a validated chapter. */
  map:string;
  openMap:string;
  validated:string;
  /** Short flag for a chapter whose boss is beaten. */
  bossFlag:string;
  bossResists:string;
  quests:string;
  badges:string;
  /** Badge names by badge id; an id missing here keeps its classic name. */
  badgeNames:Readonly<Record<string,string>>;
};

export const gradeEvery=3;
export const themes:Readonly<Record<GamificationTheme,ThemeWords>>={
  classic:{name:'Classique',story:'Chaque action utile te fait progresser.',
    grades:['Débutant','Apprenti','Initié','Confirmé','Expert','Maître'],gradeEvery,
    boss:'Boss',bossesBeaten:'Boss vaincus',bossWon:'Boss vaincu !',map:'Carte de progression',openMap:'Ouvrir la carte de progression',bossFlag:'Boss vaincu',validated:'Chapitre validé',bossResists:'Le boss résiste',quests:'Quêtes du jour',badges:'Badges',badgeNames:{}},
  adventure:{name:'Aventure',story:'Ton savoir est une quête : chaque notion explorée agrandit ta carte.',
    grades:['Écuyer','Éclaireur','Chevalier','Capitaine','Héros','Légende'],gradeEvery,
    boss:'Gardien du chapitre',bossesBeaten:'Gardiens vaincus',bossWon:'Gardien vaincu !',map:'Carte du royaume',openMap:'Ouvrir la carte du royaume',bossFlag:'Gardien vaincu',validated:'Territoire conquis',bossResists:'Le gardien résiste',quests:'Missions du jour',badges:'Trophées',
    badgeNames:{'first-step':'Premier sentier',diligent:'Infatigable',sharp:'Lame précise',reader:'Lecteur de grimoires',
      master:'Sage des notions','boss-slayer':'Vainqueur de gardien','boss-hunter':'Chasseur de gardiens',regular:'Pèlerin fidèle'}},
  space:{name:'Espace',story:'Chaque notion apprise est une étoile de plus sur ta carte du ciel.',
    grades:['Cadet','Pilote','Navigateur','Commandant','Capitaine stellaire','Amiral'],gradeEvery,
    boss:'Astéroïde géant',bossesBeaten:'Astéroïdes détruits',bossWon:'Astéroïde détruit !',map:'Carte du ciel',openMap:'Ouvrir la carte du ciel',bossFlag:'Astéroïde détruit',validated:'Constellation complète',bossResists:'L’astéroïde résiste',quests:'Missions de bord',badges:'Insignes',
    badgeNames:{'first-step':'Décollage',diligent:'Endurance orbitale',sharp:'Visée laser',reader:'Cartographe stellaire',
      master:'Constellation maîtrisée','boss-slayer':'Briseur d’astéroïde','boss-hunter':'Ceinture nettoyée',regular:'Orbite stable'}},
  garden:{name:'Jardin',story:'Tes connaissances poussent : arrose-les un peu chaque jour.',
    grades:['Graine','Pousse','Bouture','Arbuste','Arbre','Forêt'],gradeEvery,
    boss:'Grande ronce',bossesBeaten:'Ronces arrachées',bossWon:'Ronce arrachée !',map:'Plan du jardin',openMap:'Ouvrir le plan du jardin',bossFlag:'Ronce arrachée',validated:'Parterre en fleurs',bossResists:'La ronce résiste',quests:'Soins du jour',badges:'Fleurs',
    badgeNames:{'first-step':'Première graine',diligent:'Jardinier assidu',sharp:'Taille précise',reader:'Herbier',
      master:'Floraison','boss-slayer':'Ronce arrachée','boss-hunter':'Jardin dégagé',regular:'Arrosage régulier'}},
};
export const themeIds=Object.keys(themes) as GamificationTheme[];

export const themeOf=(value:unknown):GamificationTheme=>themeIds.find(id=>id===value)??'classic';

/** The first level of grade index i. */
export const gradeStart=(index:number,every:number=gradeEvery)=>index*every+1;
export type Grade={name:string;index:number;next:{name:string;level:number}|null};
/** E14-US08: the grade for a level in the active theme, with the next one and the level that reaches it. */
export function gradeFor(theme:GamificationTheme,level:number):Grade{
  const {grades,gradeEvery:every}=themes[theme];
  // Levels start at 1: grade i covers levels i*every+1 to (i+1)*every.
  const index=Math.min(Math.max(0,Math.floor((level-1)/every)),grades.length-1);
  const next=index+1<grades.length?{name:grades[index+1]!,level:gradeStart(index+1,every)}:null;
  return {name:grades[index]!,index,next};
}

export const badgeName=(theme:GamificationTheme,id:string,classic:string)=>themes[theme].badgeNames[id]??classic;
