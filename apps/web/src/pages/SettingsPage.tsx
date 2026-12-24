import {Brain,CalendarClock,Monitor,Moon,Palette,Sun,UserRound,Wrench} from 'lucide-react';
import {useState} from 'react';
import {useNavigate} from '@tanstack/react-router';
import {LearningPreferences} from '../domains/LearningPreferences';
import {LocalOnboarding} from '../domains/LocalOnboarding';
import {GamificationThemePicker} from '../domains/GamificationThemePicker';
import {LocalWorkspace} from '../domains/LocalWorkspace';
import {DataBackup} from './DataBackup';
import type {SettingsSection} from '../route-search';
import {demoToolsEnabled,setDemoTools} from '../ui/demo-tools';
import {readMotion,readTheme,saveMotion,saveTheme,type MotionChoice,type ThemeChoice} from '../ui/preferences';
import {ChoiceTiles,Tabs,type TabItem} from '../ui/Workshop';
import './pages.css';

const sectionItems:readonly TabItem<SettingsSection>[]=[{id:'apparence',label:'Apparence',icon:Palette},{id:'apprentissage',label:'Apprentissage',icon:Brain},
  {id:'revision',label:'Révision',icon:CalendarClock},{id:'espace',label:'Mon espace',icon:UserRound},{id:'avance',label:'Avancé',icon:Wrench}];

/** A miniature of the page in a given scheme, so the theme tile shows what it does. */
const preview=(scheme:'light'|'dark'|'split')=><span className={'theme-preview is-'+scheme}><i/><b/><b/><em/></span>;
const themes:{value:ThemeChoice;label:string;hint:string;icon:typeof Sun;scheme:'light'|'dark'|'split'}[]=[
  {value:'system',label:'Comme l’appareil',hint:'Suit le réglage clair ou sombre de ton appareil.',icon:Monitor,scheme:'split'},
  {value:'light',label:'Clair',hint:'Un ciel de jour, idéal en pleine lumière.',icon:Sun,scheme:'light'},
  {value:'dark',label:'Sombre',hint:'Un ciel de nuit, plus doux le soir.',icon:Moon,scheme:'dark'}];

/** E16-US02 settings, E16-US00 dark mode and motion; E16-US17: sections in tabs and illustrated choices. */
export function SettingsPage({section='apparence'}:{section?:SettingsSection}){
  const [theme,setTheme]=useState(readTheme),[motion,setMotion]=useState(readMotion),[demo,setDemo]=useState(demoToolsEnabled);
  const navigate=useNavigate();
  function pickTheme(value:ThemeChoice){setTheme(value);saveTheme(value);}
  function pickMotion(value:MotionChoice){setMotion(value);saveMotion(value);}
  const show=(next:SettingsSection)=>void navigate({to:'/reglages',search:next==='apparence'?{}:{section:next},replace:true,resetScroll:false});
  return <div className="page settings">
    <h1>Réglages</h1>
    <Tabs label="Sections des réglages" items={sectionItems} value={section} onChange={show}>
      <div hidden={section!=='apparence'} className="settings-pane">
        <section className="card settings-block" aria-labelledby="settings-look">
          <h2 id="settings-look">Apparence</h2>
          <ChoiceTiles legend="Thème" value={theme} onChange={pickTheme}
            options={themes.map(({value,label,hint,icon,scheme})=>({value,label,hint,icon,preview:preview(scheme)}))}/>
          <label className="switch-row"><input type="checkbox" checked={motion==='reduce'} onChange={event=>pickMotion(event.currentTarget.checked?'reduce':'system')}/>
            Réduire les animations<span className="muted">Les animations s’arrêtent aussi si ton appareil le demande.</span></label>
        </section>
        {/* E16-US18: the game theme moved here from « Mon espace ». */}
        <section className="card settings-block"><GamificationThemePicker/></section>
      </div>
      <div hidden={section!=='apprentissage'} className="settings-pane">
        <section className="card settings-block"><LearningPreferences part="learning" bare/></section>
      </div>
      <div hidden={section!=='revision'} className="settings-pane">
        <section className="card settings-block"><LearningPreferences part="revision" bare/></section>
      </div>
      <div hidden={section!=='espace'} className="settings-pane">
        {/* Every section stays mounted, so changing tab never cancels a save in progress. */}
        <div className="card settings-block"><LocalOnboarding/></div>
        <section className="card settings-block"><LocalWorkspace/></section>
        <section className="card settings-block" aria-labelledby="settings-backup"><DataBackup titleId="settings-backup"/></section>
      </div>
      <div hidden={section!=='avance'} className="settings-pane">
        <section className="card settings-block" aria-labelledby="settings-ai">
          <h2 id="settings-ai">L’IA dans Knowledge</h2>
          <p>Tes cours, tes notes et tes documents sont enregistrés sur l’ordinateur qui fait tourner Knowledge. Quand tu demandes quelque chose à l’IA (un plan, un chapitre, des questions, une correction), seul le texte utile à cette demande est envoyé au fournisseur d’IA choisi à l’installation.</p>
          <p>L’IA peut se tromper. Tout ce qu’elle écrit est marqué comme tel, et tu peux le modifier ou le retirer.</p>
        </section>
        <section className="card settings-block" aria-labelledby="settings-advanced">
          <h2 id="settings-advanced">Avancé</h2>
          <label className="switch-row"><input type="checkbox" checked={demo} onChange={event=>{const on=event.currentTarget.checked;setDemo(on);setDemoTools(on);}}/>
            Mode démonstration<span className="muted">Affiche des plans simulés, sans IA, pour essayer l’application. Ils sont toujours signalés comme tels.</span></label>
        </section>
      </div>
    </Tabs>
  </div>;
}
