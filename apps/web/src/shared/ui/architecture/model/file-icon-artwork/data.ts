import graphql from "@iconify-icons/vscode-icons/file-type-graphql.js";
import jsonSchema from "@iconify-icons/vscode-icons/file-type-json-schema.js";
import json from "@iconify-icons/vscode-icons/file-type-json.js";
import sql from "@iconify-icons/vscode-icons/file-type-sql.js";
import toml from "@iconify-icons/vscode-icons/file-type-toml.js";
import yaml from "@iconify-icons/vscode-icons/file-type-yaml.js";

export const dataFileArtwork = { json, "json-schema": jsonSchema, yaml, toml, sql, graphql } as const;
