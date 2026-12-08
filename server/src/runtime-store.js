const RUNTIME_KEY = "quizzr:runtime:v1";
const LOCK_KEY = "quizzr:runtime:lock";

function pause(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export function createRuntimeStore(redisClient) {
  let warnedAboutFallback = false;

  async function withLock(work) {
    if (!redisClient?.isReady) {
      if (!warnedAboutFallback) {
        console.warn("Redis unavailable: using process-local game state.");
        warnedAboutFallback = true;
      }
      return work();
    }

    const token = `${process.pid}:${crypto.randomUUID()}`;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const locked = await redisClient.set(LOCK_KEY, token, { NX: true, PX: 5000 });
      if (locked === "OK") {
        try {
          return await work();
        } finally {
          const lockOwner = await redisClient.get(LOCK_KEY);
          if (lockOwner === token) {
            await redisClient.del(LOCK_KEY);
          }
        }
      }
      await pause(50);
    }
    throw new Error("The game is busy. Please retry in a moment.");
  }

  async function mutate({ restoreRuntime, serializeRuntime }, work) {
    return withLock(async () => {
      const serialized = await redisClient?.get(RUNTIME_KEY);
      if (serialized) {
        restoreRuntime(JSON.parse(serialized));
      }
      const result = await work();
      if (redisClient?.isReady) {
        await redisClient.set(RUNTIME_KEY, JSON.stringify(serializeRuntime()));
      }
      return result;
    });
  }

  async function read({ restoreRuntime, serializeRuntime }, work) {
    return withLock(async () => {
      const serialized = await redisClient?.get(RUNTIME_KEY);
      if (serialized) {
        restoreRuntime(JSON.parse(serialized));
      }
      const result = await work();
      if (redisClient?.isReady) {
        await redisClient.set(RUNTIME_KEY, JSON.stringify(serializeRuntime()));
      }
      return result;
    });
  }

  return { mutate, read };
}
