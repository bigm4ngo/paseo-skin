import { spawn } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { listSkins, skinFilePath, skinsRoot } from "./server/library";
import { startMediaServer, type MediaServer } from "./server/media";
import { extensionOf, listSkins as listRpc, openSkinsFolder, readSkinFile } from "./shared/skins";

const RPC_FILES = [".jpg", ".jpeg", ".png", ".webp", ".gif", ".svg"];
const RPC_LIMIT = 20 * 1024 * 1024;

export default function contribute(server: PluginServerContext) {
  const media: Promise<MediaServer | null> = startMediaServer().catch((error: unknown) => {
    console.error("paseo-skin: loopback media server failed to start", error);
    return null;
  });

  server.handle(listRpc, async () => ({
    root: skinsRoot(),
    mediaBase: (await media)?.base ?? null,
    skins: await listSkins(),
  }));

  server.handle(readSkinFile, async ({ id, file }) => {
    const path = skinFilePath(id, file);
    if (path === null || !RPC_FILES.includes(extensionOf(file))) throw new Error(`"${file}" cannot be sent to this client`);
    const info = await stat(path);
    if (info.size > RPC_LIMIT) throw new Error(`"${file}" is larger than 20 MB`);
    return new Uint8Array(await readFile(path));
  });

  server.handle(openSkinsFolder, async () => {
    const path = skinsRoot();
    const command = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
    await new Promise<void>((resolve, reject) => {
      const child = spawn(command, [path], { detached: true, stdio: "ignore" });
      child.once("error", reject);
      child.once("spawn", () => {
        child.unref();
        resolve();
      });
    });
    return { path };
  });

  return async () => {
    await (await media)?.close();
  };
}
