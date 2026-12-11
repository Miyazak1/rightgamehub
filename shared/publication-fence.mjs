// Cooperative Agent admission fence, scoped by PostgreSQL database. This does
// not fence arbitrary SQL writers: deployment must also stop/pause and verify
// its complete writer inventory, then prove quiescence before taking backups.
// Finalization remains permitted so already admitted work can drain.
export const PUBLICATION_FENCE_KEY = String(0x4d4f4f5955505542n);

export function publicationBusy() {
  return Object.assign(new Error('AGENT_PUBLIC_RELEASE_WINDOW_BUSY'), {
    code: 'AGENT_PUBLIC_RELEASE_WINDOW_BUSY', statusCode: 503, retryable: true,
  });
}

// The caller must already be in a transaction. PostgreSQL releases this lock
// with that transaction, including on rollback or connection loss.
export async function tryPublicWorkAdmission(client) {
  const row = (await client.query(
    'SELECT pg_try_advisory_xact_lock_shared($1::bigint) AS acquired',
    [PUBLICATION_FENCE_KEY],
  )).rows[0];
  if (typeof row?.acquired !== 'boolean') throw new Error('AGENT_PUBLIC_FENCE_PROOF_INVALID');
  return row.acquired;
}

export async function assertPublicWorkAdmission(client) {
  if (!await tryPublicWorkAdmission(client)) throw publicationBusy();
}

// QQ holds a single connection through provider/send work. A session lock on
// that same connection covers the entire tick without exhausting a small pool.
export async function acquirePublicWorkSession(client) {
  const row = (await client.query(
    'SELECT pg_try_advisory_lock_shared($1::bigint) AS acquired',
    [PUBLICATION_FENCE_KEY],
  )).rows[0];
  if (row?.acquired !== true) {
    if (row?.acquired !== false) throw new Error('AGENT_PUBLIC_FENCE_PROOF_INVALID');
    throw publicationBusy();
  }
}

export async function releasePublicWorkSession(client) {
  const row = (await client.query(
    'SELECT pg_advisory_unlock_shared($1::bigint) AS released',
    [PUBLICATION_FENCE_KEY],
  )).rows[0];
  if (row?.released !== true) throw new Error('AGENT_PUBLIC_FENCE_RELEASE_INVALID');
}

// Two dedicated connections, QQ then API. Failure acquiring either releases
// both; no retries, schema/data writes, credentials in receipts, or lock files.
// Use assertHeld before every deployment step and release in a finally block.
export async function acquirePublicReleaseFence({ qqPool, apiPool }) {
  if (!qqPool?.connect || !apiPool?.connect || qqPool === apiPool) {
    throw new Error('AGENT_PUBLIC_FENCE_DISTINCT_POOLS_REQUIRED');
  }
  const held = [];
  let released = false;
  let lost = false;
  async function release() {
    if (released) return;
    released = true;
    let failure;
    for (const entry of [...held].reverse()) {
      let destroy = entry.broken;
      try {
        if (entry.locked && !destroy) {
          const row = (await entry.client.query(
            'SELECT pg_advisory_unlock($1::bigint) AS released', [PUBLICATION_FENCE_KEY],
          )).rows[0];
          if (row?.released !== true) throw new Error('AGENT_PUBLIC_FENCE_RELEASE_INVALID');
        }
      } catch (error) { destroy = true; failure ??= error; }
      finally { entry.client.removeListener('error', entry.onError); entry.client.release(destroy); }
    }
    if (failure) throw failure;
  }
  try {
    for (const [role, pool] of [['qq', qqPool], ['api', apiPool]]) {
      const client = await pool.connect();
      const entry = { role, client, locked: false, broken: false };
      entry.onError = () => { entry.broken = true; lost = true; };
      client.on('error', entry.onError); held.push(entry);
      let row;
      try {
        row = (await client.query(`SELECT current_database() AS database,
          pg_try_advisory_lock($1::bigint) AS acquired`, [PUBLICATION_FENCE_KEY])).rows[0];
      } catch {
        // The server may have taken the session lock before its reply was lost.
        // Never return an ambiguously locked connection to the pool.
        entry.broken = true;
        throw new Error('AGENT_PUBLIC_FENCE_ACQUISITION_UNCERTAIN');
      }
      entry.locked = row?.acquired === true;
      if (!entry.locked) {
        if (row?.acquired !== false) { entry.broken = true; throw new Error('AGENT_PUBLIC_FENCE_PROOF_INVALID'); }
        throw publicationBusy();
      }
      entry.database = row.database;
      if (typeof entry.database !== 'string' || !entry.database ||
          held.slice(0, -1).some(previous => previous.database === entry.database)) {
        throw new Error('AGENT_PUBLIC_FENCE_DISTINCT_DATABASES_REQUIRED');
      }
    }
    return Object.freeze({
      async assertHeld() {
        if (released || lost) throw new Error('AGENT_PUBLIC_FENCE_OWNERSHIP_LOST');
        try {
        for (const entry of held) {
          const row = (await entry.client.query(`SELECT EXISTS(SELECT 1 FROM pg_locks
            WHERE locktype='advisory' AND pid=pg_backend_pid() AND granted AND mode='ExclusiveLock'
              AND database=(SELECT oid FROM pg_database WHERE datname=current_database())
              AND classid=($1::bigint >> 32)::oid
              AND objid=($1::bigint & 4294967295)::oid AND objsubid=1) AS held`,
          [PUBLICATION_FENCE_KEY])).rows[0];
          if (row?.held !== true || entry.broken) throw new Error('AGENT_PUBLIC_FENCE_OWNERSHIP_LOST');
        }
        return { held: true, roles: ['qq', 'api'], cooperativeOnly: true, databaseWrites: false };
        } catch {
          lost = true;
          throw new Error('AGENT_PUBLIC_FENCE_OWNERSHIP_LOST');
        }
      },
      release,
    });
  } catch (error) {
    await release().catch(() => {});
    throw error;
  }
}
