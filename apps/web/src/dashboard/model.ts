import {domainRequest} from '../domains/domain-model';
import type {ReadingTarget} from '../activity/learning-activity';
import type {Workspace} from '../workspace/workspace-model';

export type DashboardSuggestion={kind:'create_domain'|'select_domain'|'choose_goal'|'plan_session';message:string};
export type RecentCourse={domainId:string;courseId:string;name:string;lastReadAt:string;lastReadTarget:ReadingTarget};
type Availability={status:'unavailable';message:string};
export type DashboardSnapshot={
  workspace:Workspace;
  suggestion:DashboardSuggestion;
  recentCourses:RecentCourse[];
  availability:{reviews:Availability;fragilities:Availability;progression:Availability};
};
export async function readDashboard(signal:AbortSignal){
  return await domainRequest<DashboardSnapshot>('/api/dashboard',signal);
}
