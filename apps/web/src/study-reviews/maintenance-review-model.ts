import type {Assessment,ReviewPlan} from './model';

const intervals=[7,14,30,60] as const;
const civilPattern=/^\d{4}-\d{2}-\d{2}$/u;

export type MaintenanceSuggestion=Readonly<{dueDate:string;days:1|7|14|30|60;recalledStreak:number}>;

/** Count calendar days on a timezone-free civil date, not elapsed milliseconds. */
export function addCivilDays(date:string,days:number):string|null{
  if(date.length!==10||!civilPattern.test(date)||!Number.isSafeInteger(days)||days<0)return null;
  const [year,month,day]=date.split('-').map(Number);
  if(year<1||month<1||month>12||day<1||day>31)return null;
  const cursor=new Date(0);
  // Avoid Date.UTC's legacy mapping of years 0–99 to 1900–1999.
  cursor.setUTCFullYear(year,month-1,day);
  if(cursor.getUTCFullYear()!==year||cursor.getUTCMonth()!==month-1||cursor.getUTCDate()!==day)return null;
  cursor.setUTCDate(cursor.getUTCDate()+days);
  if(!Number.isFinite(cursor.getTime())||cursor.getUTCFullYear()>9999)return null;
  return cursor.toISOString().slice(0,10);
}

export function suggestMaintenanceReview(plan:Pick<ReviewPlan,'reason'|'sessions'>,assessment:Assessment|null|undefined,today:string):MaintenanceSuggestion|null{
  if(plan.reason!=='entretien'||(assessment!=='again'&&assessment!=='recalled'))return null;
  let recalledStreak=0;
  let days:MaintenanceSuggestion['days']=1;
  if(assessment==='recalled'){
    // The server appends persisted sessions under the plan revision. This is the actual review
    // order even when timestamps tie or the local system clock moves backwards.
    recalledStreak=1;
    for(let i=plan.sessions.length-1;i>=0&&recalledStreak<intervals.length;i--){
      if(plan.sessions[i]?.assessment!=='recalled')break;
      recalledStreak++;
    }
    days=intervals[recalledStreak-1]!;
  }
  const dueDate=addCivilDays(today,days);
  return dueDate?{dueDate,days,recalledStreak}:null;
}
