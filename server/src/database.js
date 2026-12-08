import pg from "pg";

const { Pool } = pg;
let pool = null;

export async function connectDatabase() {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    return null;
  }
  pool = new Pool({ connectionString: databaseUrl });
  await pool.query(`
    CREATE TABLE IF NOT EXISTS quiz_games (
      id TEXT PRIMARY KEY,
      join_code TEXT NOT NULL,
      title TEXT NOT NULL,
      item_count INTEGER NOT NULL,
      started_at TIMESTAMPTZ,
      ended_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      results JSONB NOT NULL DEFAULT '[]'::jsonb
    );
    CREATE TABLE IF NOT EXISTS quiz_game_players (
      game_id TEXT NOT NULL REFERENCES quiz_games(id) ON DELETE CASCADE,
      participant_id TEXT NOT NULL,
      display_name TEXT NOT NULL,
      score INTEGER NOT NULL,
      streak INTEGER NOT NULL,
      PRIMARY KEY (game_id, participant_id)
    );
  `);
  console.log("PostgreSQL persistence ready.");
  return pool;
}

export async function persistCompletedGame(session) {
  if (!pool || session.status !== "ended") {
    return;
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO quiz_games (id, join_code, title, item_count, started_at, ended_at, results)
       VALUES ($1, $2, $3, $4, $5, NOW(), $6)
       ON CONFLICT (id) DO UPDATE SET results = EXCLUDED.results, ended_at = EXCLUDED.ended_at`,
      [
        session.id,
        session.joinCode,
        session.title,
        session.itemCount,
        session.questionStartedAt ? new Date(session.questionStartedAt) : null,
        JSON.stringify(session.storedResults)
      ]
    );
    for (const player of session.leaderboard) {
      await client.query(
        `INSERT INTO quiz_game_players (game_id, participant_id, display_name, score, streak)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (game_id, participant_id) DO UPDATE SET score = EXCLUDED.score, streak = EXCLUDED.streak`,
        [session.id, player.id, player.displayName, player.score, player.streak]
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Unable to persist completed game:", error.message);
  } finally {
    client.release();
  }
}
