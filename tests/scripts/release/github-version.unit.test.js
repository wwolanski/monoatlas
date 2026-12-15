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

it("resets lower components and keeps retries on the existing tag", () => {
  const tags = ["v1.2.10"];
  expect(releaseVersion(tags, [], "minor")).toBe("1.3.0");
  expect(releaseVersion(tags, [], "major")).toBe("2.0.0");
  expect(releaseVersion(tags, tags, "major")).toBe("1.2.10");
  expect(releaseVersion([], [], "major")).toBe("0.2.0");
  expect(() => releaseVersion(tags, [], "beta")).toThrow("Invalid release increment");
});
