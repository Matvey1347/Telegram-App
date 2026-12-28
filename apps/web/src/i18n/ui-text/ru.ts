import part1 from "./ru-1";
import part2 from "./ru-2";
import part3 from "./ru-3";
import ads from "./ru-ads";
import bots from "./ru-bots";
import finance from "./ru-finance";
import channels from "./ru-channels";
import operations from "./ru-operations";
import telegram from "./ru-telegram";
import aiPosting from "./ru-ai-posting";
import aiPostingRuns from "./ru-ai-posting-runs";
import notifications from "./ru-notifications";
import folders from "./ru-folders";
import shared from "./ru-shared";
import promotion from "./ru-promotion";

const ru: Record<string, string> = { ...part1, ...part2, ...part3, ...ads, ...bots, ...finance, ...channels, ...telegram, ...operations, ...notifications, ...aiPosting, ...aiPostingRuns, ...folders, ...shared, ...promotion };

export default ru;
