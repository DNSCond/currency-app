import { Devvit, JSONArray, MenuItemOnPressEvent, TriggerContext, User } from "@devvit/public-api";
import { decrementUserScoreOrThrow, getUserScore, } from "./scoreSetters.js";
import { mappingFilter, toolBox } from "./mappingFilter.js";
import { handleThanksEvent } from "./other.js";
import { scheduleJob } from "./helpers.js";

Devvit.configure({ redis: true, redditAPI: true });
const footer = '\n\n[Please Message The Moderators with any questions](https://www.reddit.com/' +
  'message/compose/?to=r/{{subredditName}}&message={{postURL}})';
Devvit.addSettings([
  {
    type: 'group',
    label: 'Point Settings',
    fields: [
      {
        type: "string",
        name: "commaCommands",
        label: "pipe (\'|\') seperated commands (whitespace removed, case insensitive)",
        helpText: "if parse as RegExp is enabled then pipes wont seperate anymore",
        defaultValue: '!point|!award| !giveAward',
      },
      {
        type: "boolean",
        name: "parseAsRegExp",
        label: "parse as RegExp",
      },
      {
        type: "select",
        name: "restrictedPointGiving",
        label: "Restrict Point Giving To?",
        options: [
          { label: 'everyone', value: 'E' },
          { label: 'Moderators', value: 'M' },
          { label: 'Original Poster (OP)', value: 'O' },
          { label: 'Approved Users', value: 'A' }, // Admins do not need to be listed here.
          { label: 'Listed Submitters', value: 'L' },
        ], multiSelect: true, defaultValue: [
          'M', 'O'
        ],
      },
      {
        type: "paragraph",
        name: "approvedListed",
        label: "list case insensitive usernames of users that may give points",
        helpText: 'only in effect if Listed Submitters is on. comma, pipe or whitespace seperated',
      },
    ],
  },
  {
    type: 'group',
    label: 'Post Settings',
    fields: [
      {
        type: "number",
        name: "pricePerPost",
        label: "how many points needed to post",
        // helpText: ''
        defaultValue: 1,
        onValidate: validateRangeInt('pricePerPost', 0, 67),
      },
      {
        type: "select",
        name: "restrictedPosting",
        label: "if a user has not enough points then?",
        helpText: 'you cam always approve it later (no refund given)',
        options: [
          { label: 'Remove the Post', value: 'R' },
          { label: 'Report the Post', value: 'F' },
        ], multiSelect: false, defaultValue: ['R'],
      },
      {
        type: "paragraph",
        name: "commentOnSuccess",
        label: "Comment to be posted when the post is successfully paid off.",
        helpText: 'supports markdown',
        defaultValue: 'Hey u/{{username}}, thanks for posting on r/{{subredditName}}, you spend {{RequiredScore}} and now have {{score}} left'
          + footer,
      },
      {
        type: "paragraph",
        name: "commentOnRemoval",
        label: "Comment to be posted when the post is removed.",
        helpText: 'supports markdown',
        defaultValue: 'Hey u/{{username}}, you currently dont have the Required Points of {{RequiredScore}} and currently have {{score}}'
          + footer,
      },
      {
        type: "string",
        name: "report_reason",
        label: "report_reason when a post is reported",
        defaultValue: 'u/currency-app: user could not pay the posting tax',
        onValidate({ value }) {
          if (typeof value === 'string') {
            if (value.length < 5 || value.length > 65) {
              return String(RangeError('report_reason.length must not be less than 5 nor greater than 65'));
            }
          }
        }
      },
    ],
  }
]);

Devvit.addTrigger({
  events: ["CommentSubmit", "CommentUpdate"],
  onEvent: handleThanksEvent,
});

function convert(str: string, { username, subredditName, RequiredScore, score, postURL }:
  { username: string, subredditName: string, RequiredScore: number, score: number, postURL: string }) {
  return `${str}`.replace(/{{author}}/gi, username)
    .replace(/{{user(?:name)?}}/gi, username)
    .replace(/{{subreddit(?:Name)?}}/gi, subredditName)
    .replace(/{{RequiredScore}}/gi, RequiredScore.toString())
    .replace(/{{score}}/gi, score.toString())
    .replace(/{{postURL}}/gi, postURL);
}

Devvit.addTrigger({
  events: ["PostSubmit"],
  async onEvent(event, context) {
    const userId = event.author?.id, username = event.author?.name, post = event.post, postId = post?.id,
      subredditName = context.subredditName || await context.reddit.getCurrentSubredditName(),
      postURL = event.post?.url;
    if (!userId || !postId || !post || !username || !postURL) return;
    const score = await getUserScore(username, context),
      RequiredScore = (await context.settings.get('pricePerPost') as number) || 0;
    if (score < RequiredScore) {
      switch (`${await context.settings.get('restrictedPosting')}`) {
        case "R": {
          const text = convert((await context.settings.get<string>('commentOnRemoval'))
            || '', { username, subredditName, RequiredScore, score, postURL });
          if (text.trim()) await (await context.reddit.submitComment({
            id: postId, text,
          })).distinguish(true);
          await context.reddit.remove(postId, false);
        } break;
        case "F": {
          const reason = convert((await context.settings.get<string>('report_reason'))
            || '', { username, subredditName, RequiredScore, score, postURL }); // @ts-expect-error
          if (reason.trim()) await context.reddit.report(post, { reason });
        } break;
      }
    } else {
      await decrementUserScoreOrThrow(username, RequiredScore, context);
      const text = convert((await context.settings.get<string>('commentOnSuccess'))
        || '', { username, subredditName, RequiredScore, score, postURL });
      if (text.trim()) {
        await (await context.reddit.submitComment({
          id: postId, text,
        })).distinguish(true);
      }
    }
  },
});

Devvit.addMenuItem({
  label: "My Current Points",
  description: 'u/currency-app',
  location: "subreddit",
  async onPress(_event: MenuItemOnPressEvent, context: Devvit.Context) {
    const username = context.username || await context.reddit.getCurrentUsername();
    if (username) {
      const score = await getUserScore(username, context);
      context.ui.showToast(`You have currently ${score} points`);
    } else {
      context.ui.showToast(`You arent logged in`);
    }
  }
});

Devvit.addTrigger({
  events: ["AppInstall", "AppUpgrade"],
  async onEvent(_, context) {
    await scheduleJob(context, 'cleanupDeletedAccounts', 3, 0);
  },
});

// i hope this wokrs
Devvit.addSchedulerJob({
  name: 'cleanupDeletedAccounts',
  async onRun(_, context) {
    const items = await context.redis.zRange('CLEANUP_LOG_KEY', 0, (new Date).setMilliseconds(0) / 1000, { by: "score" });
    if (items.length === 0) {
      return;
    } const itemsToCheck = 50;

    // Check platform is up.
    await context.reddit.getAppUser();


    const userStatuses = mappingFilter(await Promise.allSettled(items.slice(0, itemsToCheck).map(item => userActive(item.member, context))), promiseResult => {
      if (promiseResult.status === 'fulfilled') {
        return promiseResult.value;
      } else return toolBox.removeItem;
    });

    // const activeUsers = userStatuses.filter(user => user.active).map(user => user.username);
    const deletedUsers = userStatuses.filter(user => !user.active).map(user => user.username);

    await context.redis.zRem('POINTS_STORE_KEY', deletedUsers);
    await context.redis.zRem('CLEANUP_LOG_KEY', deletedUsers);
    {
      const nextTime = items.slice(itemsToCheck);
      if (nextTime.length > 0) {
        await context.scheduler.runJob({
          name: 'cleanupDeletedAccounts_Reaptearer',
          data: { array: nextTime as JSONArray },
          runAt: new Date,
        });
      }
    }
  },
});

Devvit.addSchedulerJob({
  name: 'cleanupDeletedAccounts_Reaptearer',
  async onRun(event, context) {
    const items = (event.data as any).array as { member: string; score: number; }[];
    if (items.length === 0) {
      return;
    } const itemsToCheck = 50;

    const userStatuses = mappingFilter(await Promise.allSettled(items.slice(0, itemsToCheck).map(item => userActive(item.member, context))), promiseResult => {
      if (promiseResult.status === 'fulfilled') {
        return promiseResult.value;
      } else return toolBox.removeItem;
    });

    // const activeUsers = userStatuses.filter(user => user.active).map(user => user.username);
    const deletedUsers = userStatuses.filter(user => !user.active).map(user => user.username);
    await context.redis.zRem('POINTS_STORE_KEY', deletedUsers);
    await context.redis.zRem('CLEANUP_LOG_KEY', deletedUsers);
    {
      const nextTime = items.slice(itemsToCheck);
      if (nextTime.length > 0) {
        await context.scheduler.runJob({
          name: 'cleanupDeletedAccounts_Reaptearer',
          data: { array: nextTime as JSONArray },
          runAt: new Date,
        });
      }
    }
  },
});

// https://github.com/fsvreddit/reputatorbot/blob/aa1d3220113013c25b3d902cda11fb9998330897/src/cleanupTasks.ts#L17
async function userActive(username: string, context: TriggerContext): Promise<{ username: string, active: boolean }> {
  let user: User | undefined; function result(active: boolean) { return { username, active }; }
  try {
    user = await context.reddit.getUserByUsername(username);
    return result(user !== undefined);
  } catch {
    //
  }

  // Fall back to mod note check method
  try {
    await context.reddit.getModNotes({
      subreddit: context.subredditName ?? await context.reddit.getCurrentSubredditName(),
      user: username,
    }).all();
    return result(true);
  } catch {
    return result(false);
  }
}

export default Devvit;
// https://github.com/DNSCond/frequentmuter/blob/1cb932ea040622873add3e2726070c066148c586/src/main.ts#L370
function validateRangeInt(variable: string, minInclusive: number, maxInclusive: number, allow0: boolean = false) {
  return function ({ value }) {
    try {
      // @ts-expect-error
      const b = BigInt(value); if (allow0) if (b === 0n) return undefined;
      if (b < minInclusive) throw RangeError(`${variable} must be greater than ${minInclusive}, received ${b}`);
      if (b > maxInclusive) throw RangeError(`${variable} must be less than ${maxInclusive}, received ${b}`);
    } catch (err) {
      return String(err);
    } return undefined;
  } as ({ value }: { value: number | undefined }) => string | undefined;
}
