import test from "node:test";
import assert from "node:assert/strict";
import {
  ownerCredentials,
  settingsDiff,
  transferConfiguration,
} from "./ai-posting-settings-transfer.mjs";

test("the transfer writes editorial fields and keeps the channel-own prod fields", () => {
  const prod = {
    style: "old",
    channelAvatarWatermarkX: 90,
    imageSearchSources: ["a"],
    ending: "x",
  };
  const source = {
    style: "new",
    channelAvatarWatermarkX: 10,
    imageSearchSources: ["b"],
    ending: "",
    spheres: [],
  };
  assert.deepEqual(transferConfiguration(prod, source), {
    style: "new",
    channelAvatarWatermarkX: 90,
    imageSearchSources: ["a"],
    ending: "",
    spheres: [],
  });
});

test("the diff lists changed fields and added, changed and removed list items by id", () => {
  const before = {
    style: "a",
    spheres: [
      { id: "s1", name: "Ранок" },
      { id: "s2", name: "День" },
    ],
    visualVariety: false,
  };
  const after = {
    style: "a",
    spheres: [
      { id: "s1", name: "Ранок!" },
      { id: "s3", name: "Ніч" },
    ],
    visualVariety: true,
  };
  assert.deepEqual(settingsDiff(before, after), [
    "~ spheres: Ранок! (s1)",
    "+ spheres: Ніч (s3)",
    "- spheres: День (s2)",
    "~ visualVariety: false → true",
  ]);
  assert.deepEqual(settingsDiff(before, before), []);
});

test("owner credentials come from the Main Account block only", () => {
  const file =
    "# доступы\n# Main Account Matvii\nlogin=owner@example.com\npassword=secret-1\n# Secondary Account\nlogin=other@example.com\npassword=x\n";
  assert.deepEqual(ownerCredentials(file), {
    email: "owner@example.com",
    password: "secret-1",
  });
  assert.deepEqual(
    ownerCredentials(
      "# Main Account Matvii\nlogin=\"owner@example.com\"\npassword='p w'\n",
    ),
    { email: "owner@example.com", password: "p w" },
  );
  assert.throws(
    () => ownerCredentials("# Secondary Account\nlogin=a\n"),
    /Main Account Matvii/u,
  );
});
