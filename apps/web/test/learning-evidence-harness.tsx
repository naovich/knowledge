// Chrome test harness only (not part of the app bundle): keeps one <LearningEvidence> mounted while its
// identity prop changes, which the linked-notion route never does because it remounts its whole page.
import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {RouterProvider,createMemoryHistory,createRootRoute,createRouter} from '@tanstack/react-router';
import {LearningEvidence} from '../src/domains/LearningEvidence';
import type {NotionIdentity} from '../src/domains/notion-links-model';

const ids=(window as unknown as {__evidenceIds:{a:NotionIdentity;b:NotionIdentity}}).__evidenceIds;

function Harness(){
  const [current,setCurrent]=useState<'a'|'b'>('a');
  return <main>
    <h1>Notion {current.toUpperCase()}</h1>
    <button type="button" onClick={()=>setCurrent('a')}>Afficher A</button>
    <button type="button" onClick={()=>setCurrent('b')}>Afficher B</button>
    <LearningEvidence identity={ids[current]} canMark/>
  </main>;
}

const router=createRouter({routeTree:createRootRoute({component:Harness}),history:createMemoryHistory({initialEntries:['/']})});
createRoot(document.getElementById('root')!).render(<RouterProvider router={router}/>);
