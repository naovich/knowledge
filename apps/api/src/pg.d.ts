declare module 'pg' {
  export type QueryResult<Row> = { rows: Row[]; rowCount: number | null };
  export interface PoolClient {
    query<Row = Record<string, unknown>>(text: string, values?: readonly unknown[]): Promise<QueryResult<Row>>;
    release(destroy?: boolean): void;
  }
  export class Pool {
    constructor(config: { connectionString: string; max?: number; application_name?: string });
    query<Row = Record<string, unknown>>(text: string, values?: readonly unknown[]): Promise<QueryResult<Row>>;
    connect(): Promise<PoolClient>;
    end(): Promise<void>;
    on(event: 'error', listener: (error: unknown) => void): this;
  }
}
