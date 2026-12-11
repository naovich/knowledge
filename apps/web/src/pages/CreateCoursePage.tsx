import {Link} from '@tanstack/react-router';
import {FileUp,LibraryBig} from 'lucide-react';
import './pages.css';

/** E16-US02 entry point; E16-US03 replaces it with the one-step creation from a document. */
export function CreateCoursePage(){
  return <div className="page">
    <h1>Créer un cours</h1>
    <div className="grid-2">
      <Link to="/sources" search={{}} className="card choice-card"><FileUp aria-hidden="true"/><h2>À partir d’un document</h2><p className="muted">Importe un PDF, un document Word, une page web ou un texte.</p></Link>
      <Link to="/domains" search={{domainId:undefined,courseId:undefined}} className="card choice-card"><LibraryBig aria-hidden="true"/><h2>Dans ma bibliothèque</h2><p className="muted">Choisis un domaine, puis crée le cours et son plan.</p></Link>
    </div>
  </div>;
}
