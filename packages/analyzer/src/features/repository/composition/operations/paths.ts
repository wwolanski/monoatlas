import fs from "node:fs";
import path from "node:path";

import { normalizeRepositoryTargetWith, observeRepositoryPathWith } from "#src/features/repository/infrastructure/observation/inspect-path.js";
import { gitRoot, resolveRepositoryRootWith } from "#src/features/repository/infrastructure/observation/repository-root.js";
import { createRepositoryRelativeRulePath, isRuleEnabledWith, isRuleExceptedWith } from "#src/features/repository/infrastructure/observation/rule-controls.js";

export const normalizeRepositoryTarget = normalizeRepositoryTargetWith.bind(undefined, fs);
export const observeRepositoryPath = observeRepositoryPathWith.bind(undefined, fs);
export const resolveRepositoryRoot = resolveRepositoryRootWith.bind(undefined, gitRoot);
export const repositoryRelativeRulePath = createRepositoryRelativeRulePath(path);
export const isRuleEnabled = isRuleEnabledWith.bind(undefined, repositoryRelativeRulePath);
export const isRuleExcepted = isRuleExceptedWith.bind(undefined, repositoryRelativeRulePath);
