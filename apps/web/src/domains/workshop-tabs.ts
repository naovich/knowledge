import {readTab} from '../ui/workshop-model';

/** E16-US13: tabs of the course workshop, in display order. Plan is the default and is left out of the address. */
export const workshopTabs=['plan','sources','ia','infos','parametres'] as const;
export type WorkshopTab=typeof workshopTabs[number];
export const readWorkshopTab=(raw:unknown):WorkshopTab=>readTab(workshopTabs,raw);
