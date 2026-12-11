import {Monitor,Moon,Sun} from 'lucide-react';
import {useState} from 'react';
import {LearningPreferences} from '../domains/LearningPreferences';
import {LocalOnboarding} from '../domains/LocalOnboarding';
import {GamificationThemePicker} from '../domains/GamificationThemePicker';
import {LocalWorkspace} from '../domains/LocalWorkspace';
import {demoToolsEnabled,setDemoTools} from '../ui/demo-tools';
import {readMotion,readTheme,saveMotion,saveTheme,type MotionChoice,type ThemeChoice} from '../ui/preferences';
import './pages.css';

const themes:{id:ThemeChoice;label:string;icon:typeof Sun}[]=[
  {id:'system',label:'Comme l’appareil',icon:Monitor},{id:'light',label:'Clair',icon:Sun},{id:'dark',label:'Sombre',icon:Moon}];

/** E16-US02: settings reachable from the menu; E16-US00: dark mode and motion choices. */
export function SettingsPage(){
  const [theme,setTheme]=useState(readTheme),[motion,setMotion]=useState(readMotion),[demo,setDemo]=useState(demoToolsEnabled);
  function pickTheme(value:ThemeChoice){setTheme(value);saveTheme(value);}
  function pickMotion(value:MotionChoice){setMotion(value);saveMotion(value);}
  return <div className="page settings">
    <h1>Réglages</h1>
    <section className="card settings-block" aria-labelledby="settings-look">
      <h2 id="settings-look">Apparence</h2>
      <fieldset className="choice-group"><legend>Thème</legend>
        {themes.map(({id,label,icon:Icon})=><label key={id} className="choice">
          <input type="radio" name="theme" value={id} checked={theme===id} onChange={()=>pickTheme(id)}/><Icon aria-hidden="true"/>{label}</label>)}
      </fieldset>
      <label className="switch-row"><input type="checkbox" checked={motion==='reduce'} onChange={event=>pickMotion(event.currentTarget.checked?'reduce':'system')}/>
        Réduire les animations<span className="muted">Les animations s’arrêtent aussi si ton appareil le demande.</span></label>
    </section>
    <section className="card settings-block"><LearningPreferences defaultOpen/></section>
    {/* E16-US18: the first-steps guide and the game theme moved here from « Mon espace ». */}
    <section className="card settings-block"><GamificationThemePicker/></section>
    <div className="card settings-block"><LocalOnboarding preferences={false}/></div>
    <section className="card settings-block"><LocalWorkspace/></section>
    <section className="card settings-block" aria-labelledby="settings-advanced">
      <h2 id="settings-advanced">Avancé</h2>
      <label className="switch-row"><input type="checkbox" checked={demo} onChange={event=>{const on=event.currentTarget.checked;setDemo(on);setDemoTools(on);}}/>
        Mode démonstration<span className="muted">Affiche des plans simulés, sans IA, pour essayer l’application. Ils sont toujours signalés comme tels.</span></label>
    </section>
  </div>;
}
