import { expect, it } from "vitest";
import { releaseVersion } from "../../../scripts/release/github-version.mjs";

it("starts at 0.2.0 and ignores unrelated tags and prereleases", () => {
  expect(releaseVersion(["v1.0.0-beta", "other"], [])).toBe("0.2.0");
});

it("increments the latest stable patch and reuses a release on retries", () => {
  const tags = ["v1.2.10", "v1.2.9", "v0.2.0"];
  expect(releaseVersion(tags, [])).toBe("1.2.11");
  expect(releaseVersion(tags, ["v0.2.0"])).toBe("0.2.0");
});
