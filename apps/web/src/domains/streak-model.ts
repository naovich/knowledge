/**
 * E14-US05: a soft streak. A day counts when at least one real learning action happened on it (a revision answer, a
 * notion marked as read), in the learner's local time. One day off between two active days is tolerated; two days
 * off in a row end the series. The streak counts active days only, so a pause never adds to it.
 */
export const streakPause=1;
export type SoftStreak={
  current:number;best:number;activeToday:boolean;
  /** When the current series still alive must get an active day: 'today', 'tomorrow', or null if there is none. */
  keepBy:'today'|'tomorrow'|null;
  lastActive:string|null;
};
const dayKey=(date:Date)=>date.getFullYear()+'-'+String(date.getMonth()+1).padStart(2,'0')+'-'+String(date.getDate()).padStart(2,'0');
/** Whole local days between two local dates (DST-safe: noon to noon). */
const daysBetween=(from:string,to:string)=>{
  const at=(key:string)=>{const [y,m,d]=key.split('-').map(Number);return new Date(y!,m!-1,d!,12).getTime();};
  return Math.round((at(to)-at(from))/86_400_000);
};

export function softStreak(timestamps:readonly string[],now:Date=new Date()):SoftStreak{
  // Server and browser clocks can differ a little: an action stamped slightly ahead counts for today.
  const days=[...new Set(timestamps.map(value=>new Date(value)).filter(date=>Number.isFinite(date.getTime())&&date.getTime()<=now.getTime()+3_600_000)
    .map(date=>dayKey(date.getTime()>now.getTime()?now:date)))].sort();
  const today=dayKey(now);
  if(!days.length)return {current:0,best:0,activeToday:false,keepBy:null,lastActive:null};
  let best=1,run=1;
  for(let index=1;index<days.length;index++){
    run=daysBetween(days[index-1]!,days[index]!)<=streakPause+1?run+1:1;
    best=Math.max(best,run);
  }
  const last=days.at(-1)!,gap=daysBetween(last,today);
  // The series is alive while the days off since the last active day stay within the tolerated pause.
  const alive=gap<=streakPause+1;
  return {current:alive?run:0,best,activeToday:gap===0,lastActive:last,
    keepBy:!alive||gap===0?null:gap===streakPause+1?'today':'tomorrow'};
}
