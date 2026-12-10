import { createHash, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';

import { Pool, type PoolClient } from 'pg';

import { courseNameKey, readCourseFields, readCoursePatch, type Course, type CourseStore } from './courses.ts';
import { domainNameKey, readDomainFields, type Domain, type DomainStore } from './domains.ts';
import { ApiError } from './model.ts';
import { readWorkspaceSave, readWorkspaceSnapshot, workspaceCorrupt, workspaceStale, type WorkspaceStore } from './local-workspace.ts';
import { defaultLearningPreferences, nextLearningPreferences, readLearningPreferencesPatch, readLearningPreferencesSnapshot, type LearningPreferencesStore } from './learning-preferences.ts';

import { checkReadingMarkIdentity, nextReadingMark, readingMarkView, readReadingMarkCommand, readStoredReadingMark, type ReadingMarkIdentity, type ReadingMarkStore } from './reading-marks.ts';

const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const migrationPattern = /^\d{3}_[a-z0-9_]+\.sql$/;
const domainMissing = () => new ApiError(404, 'DOMAIN_NOT_FOUND', 'Ce domaine n’existe pas.');
const courseMissing = () => new ApiError(404, 'COURSE_NOT_FOUND', 'Ce cours n’existe pas dans ce domaine.');
const staleDomain = () => new ApiError(409, 'STALE_REVISION', 'Ce domaine a changé depuis son dernier chargement.');
const staleCourse = () => new ApiError(409, 'STALE_REVISION', 'Ce cours a changé. Recharge-le avant de reprendre la modification.');
const duplicateDomain = () => new ApiError(409, 'DUPLICATE_DOMAIN', 'Un domaine porte déjà ce nom. Confirme pour conserver deux domaines distincts.');
const duplicateCourse = () => new ApiError(409, 'DUPLICATE_COURSE', 'Un cours porte déjà ce nom dans ce domaine.');

type DomainRow = {
  id: string; name: string; description: string; goal: string; revision: number;
  created_at: Date | string; updated_at: Date | string;
};
type CourseRow = DomainRow & { domain_id: string; level: Course['level'] };
type PgError = { code?: string; constraint?: string };

const iso = (value: Date | string) => value instanceof Date ? value.toISOString() : new Date(value).toISOString();
const domainFromRow = (row: DomainRow): Domain => ({
  id: row.id, name: row.name, description: row.description, goal: row.goal, revision: row.revision,
  createdAt: iso(row.created_at), updatedAt: iso(row.updated_at),
});
const courseFromRow = (row: CourseRow): Course => ({
  ...domainFromRow(row), domainId: row.domain_id, level: row.level,
});
const rowColumns = 'id, name, description, goal, revision, created_at, updated_at';
const courseColumns = 'id, domain_id, name, level, description, goal, revision, created_at, updated_at';

async function transaction<T>(pool: Pool, action: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let destroy = false;
  try {
    await client.query('BEGIN');
    const value = await action(client);
    await client.query('COMMIT');
    return value;
  } catch (error) {
    try { await client.query('ROLLBACK'); }
    catch { destroy = true; /* Preserve the original failure, but discard the unsafe client. */ }
    throw error;
  } finally {
    client.release(destroy);
  }
}

export async function migratePostgres(pool: Pool) {
  const directory = new URL('../migrations/', import.meta.url);
  const names = (await readdir(directory)).filter(name => migrationPattern.test(name)).sort();
  if (!names.length) throw new Error('Aucune migration PostgreSQL Knowledge n’est disponible.');
  await transaction(pool, async client => {
    await client.query('SELECT pg_advisory_xact_lock($1, $2)', [81015, 14]);
    await client.query(`CREATE TABLE IF NOT EXISTS public.knowledge_schema_migrations (
      version text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const applied = await client.query<{ version: string; checksum: string }>(
      'SELECT version, checksum FROM public.knowledge_schema_migrations',
    );
    const checksums = new Map(applied.rows.map(row => [row.version, row.checksum]));
    const available = new Set(names);
    const missing = applied.rows.map(row => row.version).filter(version => !available.has(version)).sort();
    if (missing.length)
      throw new Error('Migration PostgreSQL appliquée absente de cette version de Knowledge : ' + missing.join(', '));
    for (const name of names) {
      const sql = await readFile(new URL(name, directory), 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');
      const existing = checksums.get(name);
      if (existing !== undefined) {
        if (existing !== checksum) throw new Error('La migration PostgreSQL déjà appliquée a été modifiée : ' + name);
        continue;
      }
      await client.query(sql);
      await client.query('INSERT INTO public.knowledge_schema_migrations(version, checksum) VALUES ($1, $2)', [name, checksum]);
    }
  });
}

async function requireDomain(client: Pool | PoolClient, id: string) {
  if (!idPattern.test(id)) throw domainMissing();
  const result = await client.query('SELECT 1 FROM knowledge.domains WHERE id = $1', [id]);
  if (!result.rowCount) throw domainMissing();
}

function makePostgresDomainStore(pool: Pool): DomainStore {
  return {
    async list() {
      const result = await pool.query<DomainRow>(`SELECT ${rowColumns} FROM knowledge.domains ORDER BY created_at DESC, id DESC`);
      return result.rows.map(domainFromRow);
    },
    async get(id) {
      if (!idPattern.test(id)) throw domainMissing();
      const result = await pool.query<DomainRow>(`SELECT ${rowColumns} FROM knowledge.domains WHERE id = $1`, [id]);
      if (!result.rows[0]) throw domainMissing();
      return domainFromRow(result.rows[0]);
    },
    async create(input) {
      const { fields, confirmDuplicate } = readDomainFields(input, false);
      const name = fields.name!;
      return await transaction(pool, async client => {
        // Confirmed and unconfirmed writes take the same lock so an unconfirmed
        // request can never race past a confirmed duplicate insertion.
        await client.query('SELECT pg_advisory_xact_lock($1, $2)', [81015, 1401]);
        if (!confirmDuplicate) {
          const found = await client.query('SELECT 1 FROM knowledge.domains WHERE name_key = $1 LIMIT 1', [domainNameKey(name)]);
          if (found.rowCount) throw duplicateDomain();
        }
        const now = new Date().toISOString();
        const result = await client.query<DomainRow>(`INSERT INTO knowledge.domains
          (id, name, name_key, description, goal, revision, created_at, updated_at)
          VALUES ($1, $2, $3, $4, $5, 1, $6, $6) RETURNING ${rowColumns}`,
        [randomUUID(), name, domainNameKey(name), fields.description ?? '', fields.goal ?? '', now]);
        return domainFromRow(result.rows[0]!);
      });
    },
    async update(id, input) {
      if (!idPattern.test(id)) throw domainMissing();
      const { fields, confirmDuplicate, expectedRevision } = readDomainFields(input, true);
      return await transaction(pool, async client => {
        await client.query('SELECT pg_advisory_xact_lock($1, $2)', [81015, 1401]);
        const currentResult = await client.query<DomainRow>(`SELECT ${rowColumns} FROM knowledge.domains WHERE id = $1 FOR UPDATE`, [id]);
        const currentRow = currentResult.rows[0];
        if (!currentRow) throw domainMissing();
        const current = domainFromRow(currentRow);
        if (current.revision !== expectedRevision) throw staleDomain();
        const next = { ...current, ...fields };
        if (fields.name !== undefined && domainNameKey(fields.name) !== domainNameKey(current.name) && !confirmDuplicate) {
          const found = await client.query('SELECT 1 FROM knowledge.domains WHERE id <> $1 AND name_key = $2 LIMIT 1',
            [id, domainNameKey(fields.name)]);
          if (found.rowCount) throw duplicateDomain();
        }
        if (current.name === next.name && current.description === next.description && current.goal === next.goal) return current;
        const result = await client.query<DomainRow>(`UPDATE knowledge.domains SET
          name = $2, name_key = $3, description = $4, goal = $5, revision = revision + 1, updated_at = $6
          WHERE id = $1 RETURNING ${rowColumns}`,
        [id, next.name, domainNameKey(next.name), next.description, next.goal, new Date().toISOString()]);
        return domainFromRow(result.rows[0]!);
      });
    },
    async remove(id, expectedRevision) {
      if (!idPattern.test(id)) throw domainMissing();
      return await transaction(pool, async client => {
        await client.query('SELECT pg_advisory_xact_lock($1, $2)', [81015, 1401]);
        const currentResult = await client.query<DomainRow>(`SELECT ${rowColumns} FROM knowledge.domains WHERE id = $1 FOR UPDATE`, [id]);
        const currentRow = currentResult.rows[0];
        if (!currentRow) throw domainMissing();
        const current = domainFromRow(currentRow);
        if (current.revision !== expectedRevision) throw staleDomain();
        // E1-US08: the domain's courses (and their reading marks) leave the library with it, in one transaction.
        await client.query(`DELETE FROM knowledge.reading_marks WHERE course_id IN
          (SELECT id FROM knowledge.courses WHERE domain_id = $1)`, [id]);
        await client.query('DELETE FROM knowledge.courses WHERE domain_id = $1', [id]);
        await client.query('DELETE FROM knowledge.domains WHERE id = $1', [id]);
        return current;
      });
    },
  };
}

function makePostgresCourseStore(pool: Pool): CourseStore {
  return {
    async list(domainId) {
      await requireDomain(pool, domainId);
      const result = await pool.query<CourseRow>(`SELECT ${courseColumns} FROM knowledge.courses
        WHERE domain_id = $1 ORDER BY created_at DESC, id DESC`, [domainId]);
      return result.rows.map(courseFromRow);
    },
    async get(domainId, id) {
      await requireDomain(pool, domainId);
      if (!idPattern.test(id)) throw courseMissing();
      const result = await pool.query<CourseRow>(`SELECT ${courseColumns} FROM knowledge.courses WHERE domain_id = $1 AND id = $2`,
        [domainId, id]);
      if (!result.rows[0]) throw courseMissing();
      return courseFromRow(result.rows[0]);
    },
    async create(domainId, input) {
      await requireDomain(pool, domainId);
      const fields = readCourseFields(input);
      try {
        const now = new Date().toISOString();
        const result = await pool.query<CourseRow>(`INSERT INTO knowledge.courses
          (id, domain_id, name, name_key, level, description, goal, revision, created_at, updated_at)
          VALUES ($1, $2, $3, $4, $5, $6, $7, 1, $8, $8) RETURNING ${courseColumns}`,
        [randomUUID(), domainId, fields.name, courseNameKey(fields.name), fields.level, fields.description, fields.goal, now]);
        return courseFromRow(result.rows[0]!);
      } catch (error) {
        const pg = error as PgError;
        if (pg.code === '23503') throw domainMissing();
        if (pg.code === '23505') throw duplicateCourse();
        throw error;
      }
    },
    async update(domainId, id, input) {
      const { fields, expectedRevision } = readCoursePatch(input);
      try {
        return await transaction(pool, async client => {
          await requireDomain(client, domainId);
          if (!idPattern.test(id)) throw courseMissing();
          const currentResult = await client.query<CourseRow>(`SELECT ${courseColumns} FROM knowledge.courses
            WHERE domain_id = $1 AND id = $2 FOR UPDATE`, [domainId, id]);
          const currentRow = currentResult.rows[0];
          if (!currentRow) throw courseMissing();
          const current = courseFromRow(currentRow);
          if (current.revision !== expectedRevision) throw staleCourse();
          const next = { ...current, ...fields };
          if (current.name === next.name && current.level === next.level &&
            current.description === next.description && current.goal === next.goal) return current;
          const result = await client.query<CourseRow>(`UPDATE knowledge.courses SET name = $3, name_key = $4,
            level = $5, description = $6, goal = $7, revision = revision + 1, updated_at = $8
            WHERE domain_id = $1 AND id = $2 RETURNING ${courseColumns}`,
          [domainId, id, next.name, courseNameKey(next.name), next.level, next.description, next.goal, new Date().toISOString()]);
          return courseFromRow(result.rows[0]!);
        });
      } catch (error) {
        if ((error as PgError).code === '23505') throw duplicateCourse();
        throw error;
      }
    },
    async remove(domainId, id, expectedRevision) {
      return await transaction(pool, async client => {
        await requireDomain(client, domainId);
        if (!idPattern.test(id)) throw courseMissing();
        const currentResult = await client.query<CourseRow>(`SELECT ${courseColumns} FROM knowledge.courses
          WHERE domain_id = $1 AND id = $2 FOR UPDATE`, [domainId, id]);
        const currentRow = currentResult.rows[0];
        if (!currentRow) throw courseMissing();
        const current = courseFromRow(currentRow);
        if (current.revision !== expectedRevision) throw staleCourse();
        // E1-US08: reading marks reference the course row; they leave the library with it.
        await client.query('DELETE FROM knowledge.reading_marks WHERE course_id = $1', [id]);
        await client.query('DELETE FROM knowledge.courses WHERE domain_id = $1 AND id = $2', [domainId, id]);
        return current;
      });
    },
    async relocate(fromDomainId, id, toDomainId, options) {
      if (!idPattern.test(id)) throw courseMissing();
      try {
        return await transaction(pool, async client => {
          await requireDomain(client, fromDomainId);
          await requireDomain(client, toDomainId);
          const row = (await client.query<CourseRow>(`SELECT ${courseColumns} FROM knowledge.courses WHERE id = $1 FOR UPDATE`, [id])).rows[0];
          if (row && options.recover && row.domain_id === toDomainId) return courseFromRow(row);
          if (!row || row.domain_id !== fromDomainId) throw courseMissing();
          const current = courseFromRow(row);
          if (!options.recover && current.revision !== options.expectedRevision) throw staleCourse();
          const name = options.name ?? current.name;
          const result = await client.query<CourseRow>(`UPDATE knowledge.courses SET domain_id = $2, name = $3, name_key = $4,
            revision = revision + 1, updated_at = $5 WHERE id = $1 RETURNING ${courseColumns}`,
          [id, toDomainId, name, courseNameKey(name), new Date().toISOString()]);
          return courseFromRow(result.rows[0]!);
        });
      } catch (error) {
        if ((error as PgError).code === '23505') throw duplicateCourse();
        throw error;
      }
    },
  };
}

function makePostgresWorkspaceStore(pool:Pool):WorkspaceStore {
  type Row={name:string;revision:string;created_at:Date|string};
  async function get(query:Pool|PoolClient){
    const res=await query.query<Row>('SELECT name, revision, created_at FROM knowledge.local_workspace WHERE singleton');
    const row=res.rows[0];
    return row?readWorkspaceSnapshot({name:row.name,revision:Number(row.revision),createdAt:iso(row.created_at)}):null;
  }
  return {
    get:()=>get(pool),
    async save(input){
      const {name,expected}=readWorkspaceSave(input);
      return await transaction(pool,async client=>{
        // Also serializes simultaneous first writes, when no SQL row can be locked yet.
        await client.query('SELECT pg_advisory_xact_lock($1, $2)',[81015,1402]);
        const current=await get(client);
        if((current?.revision??0)!==expected)throw workspaceStale();
        if(current?.name===name)return current;
        if(!Number.isSafeInteger(expected+1))throw workspaceCorrupt();
        const next={name,revision:expected+1,createdAt:current?.createdAt??new Date().toISOString()};
        if(current)await client.query('UPDATE knowledge.local_workspace SET name = $1, revision = $2 WHERE singleton',[next.name,next.revision]);
        else await client.query('INSERT INTO knowledge.local_workspace (singleton,name,revision,created_at) VALUES (true,$1,$2,$3)',
          [next.name,next.revision,next.createdAt]);
        return next;
      });
    },
  };
}

function makePostgresLearningPreferences(pool:Pool):LearningPreferencesStore {
  type Row={settings:Record<string,unknown>;revision:string;updated_at:Date|string};
  async function get(query:Pool|PoolClient){
    const res=await query.query<Row>('SELECT settings, revision, updated_at FROM knowledge.learning_preferences WHERE singleton');
    const row=res.rows[0];
    return row?readLearningPreferencesSnapshot({...row.settings,revision:Number(row.revision),updatedAt:iso(row.updated_at)}):defaultLearningPreferences();
  }
  return {
    get:()=>get(pool),
    async patch(input){
      const patch=readLearningPreferencesPatch(input);
      return await transaction(pool,async client=>{
        await client.query('SELECT pg_advisory_xact_lock($1, $2)',[81015,1403]);
        const current=await get(client);
        const saved=nextLearningPreferences(current,patch);
        if(saved===current)return current;
        const {revision,updatedAt,...settings}=saved;
        if(current.revision)await client.query('UPDATE knowledge.learning_preferences SET settings = $1, revision = $2, updated_at = $3 WHERE singleton',
          [settings,revision,updatedAt]);
        else await client.query('INSERT INTO knowledge.learning_preferences (singleton,settings,revision,updated_at) VALUES (true,$1,$2,$3)',
          [settings,revision,updatedAt]);
        return saved;
      });
    },
  };
}

function makePostgresReadingMarks(pool:Pool):ReadingMarkStore&{hasAny():Promise<boolean>}{
  // Membership verification may itself read via this pool. Only one reader
  // command at a time holds a transaction here, leaving connections available.
  let tail=Promise.resolve();
  async function load(query:Pool|PoolClient,{courseId,notionId}:ReadingMarkIdentity){
    const row=(await query.query<{revision:number;events:unknown}>(
      'SELECT revision, events FROM knowledge.reading_marks WHERE course_id=$1 AND notion_id=$2',[courseId,notionId])).rows[0];
    return row?readStoredReadingMark(row.revision,row.events):{revision:0,events:[]};
  }
  return {
    async hasAny(){return Boolean((await pool.query('SELECT 1 FROM knowledge.reading_marks LIMIT 1')).rowCount);},
    async read(identity){return readingMarkView(await load(pool,checkReadingMarkIdentity(identity)));},
    async set(identity,input,verify){
      const id=checkReadingMarkIdentity(identity),command=readReadingMarkCommand(input);
      const pending=tail.then(()=>transaction(pool,async client=>{
        // A per-identity lock also serializes the first write, when no row exists.
        await client.query('SELECT pg_advisory_xact_lock($1, hashtext($2))',[81016,id.courseId+':'+id.notionId]);
        await verify();
        const before=await load(client,id);
        const next=nextReadingMark(before,command);
        if(next===before)return readingMarkView(before);
        try{
          await client.query(
            `INSERT INTO knowledge.reading_marks(course_id,notion_id,revision,events) VALUES ($1,$2,$3,$4)
             ON CONFLICT (course_id,notion_id) DO UPDATE SET revision=EXCLUDED.revision,events=EXCLUDED.events`,
            [id.courseId,id.notionId,next.revision,JSON.stringify(next.events)]);
        }catch(error){
          // E1-US08: the course was deleted meanwhile; answer as for any missing course.
          if((error as PgError).code==='23503')throw courseMissing();
          throw error;
        }
        return readingMarkView(next);
      }));
      tail=pending.then(()=>{},()=>{});
      return await pending;
    },
    async rebindCourse(identity,toCourseId){
      const from=checkReadingMarkIdentity(identity),to=checkReadingMarkIdentity({courseId:toCourseId,notionId:from.notionId});
      if(from.courseId===to.courseId)return 0;
      const pending=tail.then(()=>transaction(pool,async client=>{
        for(const key of [from,to].map(id=>id.courseId+':'+id.notionId).sort())
          await client.query('SELECT pg_advisory_xact_lock($1, hashtext($2))',[81016,key]);
        const before=await load(client,from);
        if(!before.revision)return 0;
        const current=await load(client,to);
        if(current.revision&&JSON.stringify(current)!==JSON.stringify(before))
          throw new ApiError(422,'READING_MARK_UNREADABLE','Le marquage de lecture enregistré est illisible. Rien n’a été modifié.');
        if(!current.revision)await client.query('UPDATE knowledge.reading_marks SET course_id=$3 WHERE course_id=$1 AND notion_id=$2',
          [from.courseId,from.notionId,to.courseId]);
        else await client.query('DELETE FROM knowledge.reading_marks WHERE course_id=$1 AND notion_id=$2',[from.courseId,from.notionId]);
        return 1;
      }));
      tail=pending.then(()=>{},()=>{});
      return await pending;
    },
  };
}

export async function makePostgresStores(connectionString: string) {
  let url: URL;
  try { url = new URL(connectionString); } catch { throw new Error('KNOWLEDGE_POSTGRES_URL doit être une URL PostgreSQL valide.'); }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:')
    throw new Error('KNOWLEDGE_POSTGRES_URL doit utiliser le protocole postgres:// ou postgresql://.');
  const pool = new Pool({ connectionString, max: 10, application_name: 'knowledge-api' });
  pool.on('error', (error: unknown) => {
    const code = typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
      ? ' (' + error.code + ')' : '';
    // Never print the error object: driver messages can contain connection details.
    console.error('Knowledge PostgreSQL : connexion inactive interrompue' + code + '. Le pool tentera de se reconnecter.');
  });
  try { await migratePostgres(pool); }
  catch (error) { await pool.end(); throw error; }
  let closing: Promise<void> | undefined;
  return {
    domains: makePostgresDomainStore(pool),
    courses: makePostgresCourseStore(pool),
    workspace: makePostgresWorkspaceStore(pool),
    learningPreferences: makePostgresLearningPreferences(pool),
    readingMarks: makePostgresReadingMarks(pool),
    close: () => closing ??= pool.end(),
  };
}
