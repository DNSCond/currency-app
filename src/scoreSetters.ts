import { TriggerContext } from "@devvit/public-api";
export async function setUserScore(username: string, newScore: number, context: TriggerContext) {
  const rtV = context.redis.zAdd('POINTS_STORE_KEY', { member: username, score: newScore });
  await context.redis.zAdd('CLEANUP_LOG_KEY', { member: username, score: (new Date).setMilliseconds(0) / 1000 });
  return rtV;
}

export async function getUserScore(username: string, context: TriggerContext) {
  return (await context.redis.zScore('POINTS_STORE_KEY', username)) || 0;
}

export async function incrementUserScore(username: string, by: number, context: TriggerContext) {
  const newScore = (await getUserScore(username, context)) + by;
  return setUserScore(username, newScore, context);
}

export async function decrementUserScoreOrThrow(username: string, by: number, context: TriggerContext) {
  const newScore = (await getUserScore(username, context)) - by;
  if (newScore < 0) throw new RangeError(`${username}'s score is less than 0 if i did that`);
  return setUserScore(username, newScore, context);
}