import { createAdapter } from "@socket.io/redis-adapter";
import { createClient } from "redis";

export async function connectRedis() {
  const redisUrl = process.env.REDIS_URL?.trim();
  if (!redisUrl) {
    return { client: null, adapter: null };
  }

  const client = createClient({ url: redisUrl });
  client.on("error", (error) => console.error("Redis error:", error.message));
  await client.connect();
  const publisher = client.duplicate();
  const subscriber = client.duplicate();
  await Promise.all([publisher.connect(), subscriber.connect()]);

  return {
    client,
    adapter: createAdapter(publisher, subscriber)
  };
}

export async function syncLeaderboard(redisClient, joinCode, leaderboard) {
  if (!redisClient?.isReady) {
    return;
  }
  const key = `quizzr:leaderboard:${joinCode}`;
  const profileKey = `quizzr:leaderboard:${joinCode}:players`;
  const commands = leaderboard.map((player) => ({
    score: player.score,
    value: player.id
  }));
  if (commands.length) {
    await redisClient.zAdd(key, commands);
    await Promise.all(
      leaderboard.map((player) => redisClient.hSet(profileKey, player.id, player.displayName))
    );
  }
  await Promise.all([redisClient.expire(key, 60 * 60 * 24), redisClient.expire(profileKey, 60 * 60 * 24)]);
}
