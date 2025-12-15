import { type CommentSubmit, type CommentUpdate } from "@devvit/protos";
import { TriggerContext } from "@devvit/public-api";
import { isLinkId } from "@devvit/public-api/types/tid.js";
import { incrementUserScore } from "./scoreSetters.js";
import { RegExp_escape } from "./regexpEscape.js";

// https://github.com/fsvreddit/reputatorbot/blob/aa1d3220113013c25b3d902cda11fb9998330897/src/utility.ts#L7
async function isModerator(context: TriggerContext, subredditName: string, username: string): Promise<boolean> {
  const filteredModeratorList = await context.reddit.getModerators({ subredditName, username }).all();
  return filteredModeratorList.length > 0;
}

async function isApproved(context: TriggerContext, subredditName: string, username: string): Promise<boolean> {
  const filteredModeratorList = await context.reddit.getApprovedUsers({ subredditName, username }).all();
  return filteredModeratorList.length > 0;
}

export async function handleThanksEvent(event: CommentSubmit | CommentUpdate, context: TriggerContext) {
  if (!event.comment || !event.post || !event.author || !event.subreddit) {
    console.log('Devvit.Error: properties undefined');
    return;
  }

  if (isLinkId(event.comment.parentId)) {
    // Points can't be awarded in a top level comment.
    console.log('Devvit.Error: Top Level Comment tries to award');
    return;
  }

  if (event.author.name === context.appName || event.author.name === "AutoModerator") {
    // Prevent bot account or Automod granting points
    console.log('Devvit.Error: Subreddit-ModTeam or Automoderator try to award');
    return;
  }

  const settings = await context.settings.getAll(),
    commands = settings['commaCommands'] as string,
    body = event.comment?.body, subredditName = context.subredditName || await context.reddit.getCurrentSubredditName();
  if (!commands) { console.log('Devvit.Error: no commands configured'); return; } let matched = false;
  if (settings['parseAsRegExp'] && body) {
    const regexp = RegExp(commands, 'i');
    matched = regexp.test(body);
  } else {
    const matchers = commands.replace(/\s+/g, '').split(/\|/g).map(command => RegExp(RegExp_escape(command), 'i'));
    matched = matchers.some(matcher => matcher.test(body));
  }
  // do mods really need their own command?
  if (!matched) {
    console.log('ignore comment that doesnt award');
    return;
  }

  const restrictedPointGiving = (settings['restrictedPointGiving'] as string[] | undefined)?.join().replace(/,/g, '') || '',
    OPUsername = event.author.name;
  let mayGivePoints = false;

  if (restrictedPointGiving.includes('M')) {
    mayGivePoints = (await isModerator(context, subredditName, OPUsername)) || mayGivePoints;
  }

  if (restrictedPointGiving.includes('A')) {
    mayGivePoints = (await isApproved(context, subredditName, OPUsername)) || mayGivePoints;
  }

  if (restrictedPointGiving.includes('L') && !mayGivePoints) {
    mayGivePoints = ((settings['approvedListed'] as string | undefined) || '').toLowerCase().split(/[\s,|]+/).some(str => str === OPUsername);
  }

  {
    const postId = context.postId;
    if (restrictedPointGiving.includes('O') && postId) {
      mayGivePoints = OPUsername === (await context.reddit.getPostById(postId)).authorName;
    }
  }

  if (mayGivePoints) {
    const parentComment = await context.reddit.getCommentById(event.comment.parentId);

    if (parentComment.authorName === context.appName || parentComment.authorName === "AutoModerator") {
      // Cannot award points to Automod or the app account
      console.log("Cannot award points to Automod or the app account");
      return;
    } else if (parentComment.authorName === event.author.name) {
      // Op awards own.
      console.log("Op awards own.");
      return;
    } else {
      const redisKey = `thanks-${parentComment.id}-${event.author.name}`;
      const alreadyThanked = await context.redis.get(redisKey);
      if (alreadyThanked) {
        console.log(`${event.comment.id}: Comment ${parentComment.id} has already been thanked.`);
        return;
      }
      // i feel like this is needed and not at the same time, not sure why.
      const parentCommentUser = await parentComment.getAuthor();
      if (!parentCommentUser) {
        console.log("Parent comment user is shadowbanned or suspended. Cannot proceed.");
        return;
      }

      console.log('success');
      await incrementUserScore(parentCommentUser.username, 1, context);
      await context.redis.set(redisKey, (new Date).toISOString());
    }
  }
}
