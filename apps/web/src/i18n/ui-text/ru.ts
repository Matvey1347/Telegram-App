import part1 from "./ru-1";
import part2 from "./ru-2";
import part3 from "./ru-3";
import ads from "./ru-ads";
import promotion from "./ru-promotion";

const ru: Record<string, string> = { ...part1, ...part2, ...part3, ...ads, ...promotion };

export default ru;
