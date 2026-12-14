import { contextBridge, ipcRenderer } from "electron";

function readArg(prefix: string): string {
  const match = process.argv.find((arg) => arg.startsWith(prefix));
  return match ? match.slice(prefix.length) : "";
}

const apiBaseUrl = readArg("--bava-api-url=");
const apiToken = readArg("--bava-api-token=");

if (apiBaseUrl) {
  contextBridge.exposeInMainWorld("__BAVA_ATLAS_CONFIG__", {
    apiBaseUrl,
    ...(apiToken ? { apiToken } : {}),
  });
}

contextBridge.exposeInMainWorld("__BAVA_ATLAS_DESKTOP__", {
  isDesktop: true,
  openStorageFolder: () => ipcRenderer.invoke("bava:open-storage"),
  openDataFolder: () => ipcRenderer.invoke("bava:open-data"),
  openExternal: (url: string) => ipcRenderer.invoke("bava:open-external", url),
  getDesktopInfo: () => ipcRenderer.invoke("bava:get-info"),
});
