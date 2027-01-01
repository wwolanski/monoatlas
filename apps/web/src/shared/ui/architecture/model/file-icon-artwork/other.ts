import file from "@iconify-icons/vscode-icons/default-file.js";
import config from "@iconify-icons/vscode-icons/file-type-config.js";
import image from "@iconify-icons/vscode-icons/file-type-image.js";
import license from "@iconify-icons/vscode-icons/file-type-license.js";
import log from "@iconify-icons/vscode-icons/file-type-log.js";
import shell from "@iconify-icons/vscode-icons/file-type-shell.js";
import text from "@iconify-icons/vscode-icons/file-type-text.js";

export const otherFileArtwork = { file, image, shell, license, "file-log": log, "file-config": config, text } as const;
