import folder from "@iconify-icons/vscode-icons/default-folder.js";
import app from "@iconify-icons/vscode-icons/folder-type-app.js";
import client from "@iconify-icons/vscode-icons/folder-type-client.js";
import module from "@iconify-icons/vscode-icons/folder-type-module.js";
import packageIcon from "@iconify-icons/vscode-icons/folder-type-package.js";
import server from "@iconify-icons/vscode-icons/folder-type-server.js";
import src from "@iconify-icons/vscode-icons/folder-type-src.js";

export const projectFolderArtwork = { folder, app, client, server, module, package: packageIcon, src } as const;
