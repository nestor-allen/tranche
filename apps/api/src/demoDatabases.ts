import { createHash, randomBytes } from 'node:crypto';
import { type Db, createDb, runMigrations } from '@tranche/db';
import { TRPCError } from '@trpc/server';
import { sql } from 'drizzle-orm';
import { businessDate } from './context.ts';
import { loadDemo } from './services/demo.ts';

const MINUTE_MS = 60_000;
/** When the demo is full, a newcomer may take the place of someone who has been away this long. */
const REPLACEABLE_MS = 5 * MINUTE_MS;

interface Options {
  /** A server where databases may be created and dropped freely. */
  serverUrl: string;
  /** Every database made here starts with this. Leftovers with the same prefix are dropped at the start. */
  prefix: string;
  maxVisitors: number;
  idleMs: number;
  now: () => Date;
}
interface Database { name: string; db: Db; close: () => Promise<void> }
interface Visitor { ready: Promise<Database>; lastSeen: number }
/** `template` is copied and never connected to. `lobby` answers people who have not signed in yet. */
interface Generation { date: string; template: string; lobby: Database }

/**
 * Gives each visitor to the public demo a private copy of a prepared database,
 * so nobody sees or spoils what anyone else is doing.
 */
export class DemoDatabases {
  readonly #options: Options;
  readonly #server: ReturnType<typeof createDb>;
  readonly #visitors = new Map<string, Visitor>();
  #current: Generation | undefined;
  #retired: Generation[] = [];

  constructor(options: Options) {
    this.#options = options;
    this.#server = createDb(options.serverUrl, { max: 2 });
    this.#server.pool.on('error', () => {}); // the next query reports it
  }

  async start(): Promise<void> {
    const { rows } = await this.#server.db.execute<{ datname: string }>(sql`select datname from pg_database where starts_with(datname, ${this.#options.prefix})`);
    for (const { datname } of rows) await this.#drop(datname);
    this.#current = await this.#prepare();
  }

  get lobby(): Db {
    return this.#current!.lobby.db;
  }

  /** The visitor's own database, or null if they never had one or it has been cleaned up. */
  async find(token: string): Promise<Db | null> {
    const visitor = this.#visitors.get(token);
    if (!visitor) return null;
    visitor.lastSeen = this.#time();
    return (await visitor.ready).db;
  }

  async create(): Promise<{ token: string; db: Db }> {
    if (this.#visitors.size >= this.#options.maxVisitors) await this.#makeRoom();
    const token = randomBytes(32).toString('base64url');
    const name = `${this.#options.prefix}v_${createHash('sha256').update(token).digest('hex').slice(0, 32)}`;
    const ready = this.#copy(name, this.#current!.template);
    this.#visitors.set(token, { ready, lastSeen: this.#time() }); // before waiting, so the limit holds
    try {
      return { token, db: (await ready).db };
    } catch (error) {
      this.#visitors.delete(token);
      throw error;
    }
  }

  /** Run every minute. Throws if the database server is gone. */
  async sweep(): Promise<void> {
    for (const old of this.#retired.splice(0)) {
      await old.lobby.close();
      await this.#drop(old.template);
    }
    const cutoff = this.#time() - this.#options.idleMs;
    for (const [token, { lastSeen }] of this.#visitors) if (lastSeen <= cutoff) await this.#remove(token);
    // Demo dates are relative to today, so a new day needs new data. The old copy goes next time, once nobody is using it.
    if (this.#current!.date !== businessDate(this.#options.now())) {
      const next = await this.#prepare();
      this.#retired.push(this.#current!);
      this.#current = next;
    }
    await this.#server.db.execute(sql`select 1`);
  }

  async close(): Promise<void> {
    for (const token of [...this.#visitors.keys()]) await this.#remove(token);
    for (const old of [...this.#retired, ...(this.#current ? [this.#current] : [])]) {
      await old.lobby.close();
      await this.#drop(old.template);
    }
    await this.#server.pool.end();
  }

  #time = () => this.#options.now().getTime();

  async #makeRoom(): Promise<void> {
    const [longestAway] = [...this.#visitors].sort(([, a], [, b]) => a.lastSeen - b.lastSeen);
    if (!longestAway || longestAway[1].lastSeen > this.#time() - REPLACEABLE_MS) {
      throw new TRPCError({ code: 'TOO_MANY_REQUESTS', message: 'The demo is full right now. Please try again in a few minutes.' });
    }
    await this.#remove(longestAway[0]);
  }

  async #remove(token: string): Promise<void> {
    const visitor = this.#visitors.get(token);
    this.#visitors.delete(token);
    await visitor?.ready.then((database) => database.close());
  }

  async #prepare(): Promise<Generation> {
    const { prefix, now } = this.#options;
    const date = businessDate(now());
    const suffix = randomBytes(4).toString('hex');
    const template = `${prefix}template_${suffix}`;
    await this.#server.db.execute(sql.raw(`CREATE DATABASE ${template}`));
    const { db, pool } = this.#connect(template);
    try {
      await runMigrations(db);
      await loadDemo({ db, now });
    } finally {
      await pool.end(); // a database with connections cannot be copied
    }
    return { date, template, lobby: await this.#copy(`${prefix}lobby_${suffix}`, template) };
  }

  async #copy(name: string, template: string): Promise<Database> {
    await this.#server.db.execute(sql.raw(`CREATE DATABASE ${name} TEMPLATE ${template}`));
    const { db, pool } = this.#connect(name);
    return { name, db, close: async () => { await pool.end(); await this.#drop(name); } };
  }

  #connect(name: string) {
    const url = new URL(this.#options.serverUrl);
    url.pathname = `/${name}`;
    const connection = createDb(url.href, { max: 3, idleTimeoutMillis: 5_000 });
    connection.pool.on('error', () => {});
    return connection;
  }

  /** Names are made above from a prefix and hex digits, never from input. */
  #drop = (name: string) => this.#server.db.execute(sql.raw(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`));
}
